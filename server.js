const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// --- 游戏变量 ---
let players = [];
let deck = [];
let drawPile = []; // 摸牌堆，固定20张，每张记录是否为香蕉牌
let discardPile = []; // 结构: { card: {color, value}, rotation: 12 }
let turnIndex = 0;
let direction = 1;
let gameStarted = false;
let currentColor = '';
let hostId = null; // 房主ID

const COLORS = ['red', 'yellow', 'green', 'blue'];
const VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', '+2'];
const WILD_VALUES = ['wild', '+4'];
const SPECIAL_VALUES = ['banana']; // 特殊道具牌

// --- 辅助函数 ---
function createDeck() {
    let d = [];
    COLORS.forEach(c => {
        d.push({ color: c, value: '0' });
        for (let i = 0; i < 2; i++) {
            VALUES.slice(1).forEach(v => d.push({ color: c, value: v }));
        }
    });
    for (let i = 0; i < 4; i++) {
        WILD_VALUES.forEach(v => d.push({ color: 'black', value: v }));
    }
    // 添加香蕉牌（整局只有2张）
    d.push({ color: 'yellow', value: 'banana' });
    d.push({ color: 'red', value: 'banana' });

    return d.sort(() => Math.random() - 0.5);
}

// 填充摸牌堆（从deck中取20张）
function refillDrawPile() {
    drawPile = [];
    const cardsToTake = Math.min(20, deck.length);

    for (let i = 0; i < cardsToTake; i++) {
        const card = deck.pop();
        drawPile.push({
            card: card,
            isBanana: false, // 初始摸牌堆里的牌都是背面朝下
            isUsedBanana: false // 只有被使用后放入的香蕉牌才显示正面
        });
    }

    // 如果不够20张，从弃牌堆洗牌补充
    if (drawPile.length < 20 && discardPile.length > 1) {
        const top = discardPile.pop();
        const reshuffled = discardPile.map(p => p.card).sort(() => Math.random() - 0.5);
        discardPile = [top];
        deck = reshuffled;

        const needMore = 20 - drawPile.length;
        for (let i = 0; i < needMore && deck.length > 0; i++) {
            const card = deck.pop();
            drawPile.push({
                card: card,
                isBanana: false, // 背面朝下
                isUsedBanana: false
            });
        }
    }
}

// 检查出牌合法性
function isPlayable(card, topObj, currentClr) {
    if (card.color === 'black') return true; // 万能牌
    if (card.value === 'banana') return true; // 香蕉牌随时可出
    if (card.color === currentClr) return true;
    if (card.value === topObj.card.value) return true;
    return false;
}

// 广播状态
function updateGame(msg = "", type = "info") {
    const topObj = discardPile[discardPile.length - 1];
    // 只发送弃牌堆最近的5张，减少数据量，用于视觉堆叠
    const visiblePile = discardPile.slice(-5);

    const publicState = {
        pile: visiblePile,
        drawPile: drawPile, // 发送整个摸牌堆（20张）
        currentColor: currentColor || topObj.card.color,
        currentPlayerId: players[turnIndex] ? players[turnIndex].id : null,
        players: players.map(p => ({
            id: p.id,
            name: p.name,
            cardCount: p.hand.length,
            isHost: p.id === hostId
        })),
        gameStarted: gameStarted,
        msg: { text: msg, type: type }
    };

    players.forEach(p => {
        io.to(p.id).emit('gameState', {
            ...publicState,
            myHand: p.hand,
            isMyTurn: p.id === players[turnIndex].id,
            isHost: p.id === hostId
        });
    });
}

function nextTurn() {
    turnIndex = (turnIndex + direction + players.length) % players.length;
}

io.on('connection', (socket) => {
    // 玩家加入
    socket.on('joinGame', (name) => {
        if (gameStarted) {
            socket.emit('toast', "游戏已开始，无法加入");
            return;
        }

        // 第一个人成为房主
        if (players.length === 0) hostId = socket.id;

        players.push({ id: socket.id, name: name || `Player${players.length+1}`, hand: [] });

        // 广播大厅状态
        io.emit('lobbyUpdate', {
            players: players.map(p => ({ name: p.name, isHost: p.id === hostId })),
            isHost: socket.id === hostId
        });
    });

    // 开始游戏 (仅房主)
    socket.on('startGame', () => {
        if (socket.id !== hostId) return;
        if (players.length < 2) {
            socket.emit('toast', "至少需要2名玩家！");
            return;
        }

        deck = createDeck();
        // 第一张牌处理
        let firstCard = deck.pop();
        while(firstCard.color === 'black' || firstCard.value === 'banana') {
            deck.unshift(firstCard);
            deck.sort(() => Math.random() - 0.5);
            firstCard = deck.pop();
        }
        discardPile = [{ card: firstCard, rotation: (Math.random()*40)-20 }];
        currentColor = firstCard.color;

        // 给每个玩家发7张牌
        players.forEach(p => {
            p.hand = [];
            for (let i = 0; i < 7; i++) {
                if (deck.length > 0) {
                    p.hand.push(deck.pop());
                }
            }
        });

        // 填充摸牌堆
        refillDrawPile();

        turnIndex = 0;
        direction = 1;
        gameStarted = true;
        updateGame("游戏开始！");
    });

    // 摸牌逻辑 (含自动跳过和香蕉牌检测)
    socket.on('drawCard', () => {
        if (!gameStarted || players[turnIndex].id !== socket.id) return;

        // 如果摸牌堆空了，重新填充
        if (drawPile.length === 0) {
            refillDrawPile();
            if (drawPile.length === 0) {
                io.emit('toast', "无牌可摸，跳过");
                nextTurn();
                updateGame();
                return;
            }
            io.emit('toast', "🔄 摸牌堆已重新填充！");
        }

        const player = players.find(p => p.id === socket.id);
        const drawnItem = drawPile.pop(); // 从摸牌堆顶部取牌
        const newCard = drawnItem.card;

        // 检查是否摸到被使用的香蕉牌（正面朝上的陷阱）
        if (drawnItem.isUsedBanana) {
            // 摸到香蕉陷阱！罚摸3张
            player.hand.push(newCard);

            io.emit('toast', `🍌💥 ${player.name} 踩到香蕉陷阱！罚摸3张牌！`);

            // 罚摸3张牌
            for (let i = 0; i < 3; i++) {
                if (drawPile.length === 0) {
                    refillDrawPile();
                    if (drawPile.length === 0) break;
                }
                if (drawPile.length > 0) {
                    const penaltyItem = drawPile.pop();
                    player.hand.push(penaltyItem.card);
                }
            }

            nextTurn();
            updateGame(`${player.name} 踩到香蕉陷阱，罚摸了4张牌（含香蕉牌）！`);
            return;
        }

        player.hand.push(newCard);

        const topObj = discardPile[discardPile.length - 1];

        // 判断刚摸的牌能不能出
        if (isPlayable(newCard, topObj, currentColor)) {
            // 可以出，不切回合，提示玩家
            updateGame(`摸到了 ${newCard.color}${newCard.value}，可以出牌！`);
        } else {
            // 无法出，自动跳过
            nextTurn();
            updateGame(`${player.name} 摸了一张牌但无法出牌，自动跳过。`);
        }
    });

    // 出牌逻辑
    socket.on('playCard', (data) => {
        if (!gameStarted || players[turnIndex].id !== socket.id) return;

        const player = players.find(p => p.id === socket.id);
        const card = player.hand[data.index];
        const topObj = discardPile[discardPile.length - 1];

        if (isPlayable(card, topObj, currentColor)) {
            player.hand.splice(data.index, 1);

            // 香蕉牌处理：随机插入摸牌堆下方2-5张位置
            if (card.value === 'banana') {
                // 如果摸牌堆为空，先填充
                if (drawPile.length === 0) {
                    refillDrawPile();
                }

                // 计算插入位置：从底部往上数2-5张的位置
                // drawPile[0]是底部，drawPile[length-1]是顶部
                let insertPos;
                if (drawPile.length <= 5) {
                    // 如果牌堆少于5张，随机插入0到length-2之间
                    insertPos = Math.floor(Math.random() * Math.max(1, drawPile.length - 1));
                } else {
                    // 从底部往上数2-5张：索引为1到4之间随机
                    insertPos = Math.floor(Math.random() * 4) + 1; // 1,2,3,4
                }

                drawPile.splice(insertPos, 0, {
                    card: card,
                    isBanana: false, // 不是检测标记
                    isUsedBanana: true // 标记为被使用的香蕉牌，正面朝上
                });

                // 设置当前颜色为香蕉牌的颜色
                currentColor = card.color;

                io.emit('toast', `🍌 ${player.name} 放置了香蕉陷阱！`);

                if (player.hand.length === 0) {
                    io.emit('gameOver', player.name);
                    gameStarted = false;
                    players = [];
                    hostId = null;
                    return;
                }

                if (player.hand.length === 1) {
                    io.emit('toast', `⚠️ ${player.name} UNO!!`);
                }

                nextTurn();
                updateGame(`${player.name} 使用了香蕉牌！摸牌堆里有陷阱了...`);
                return;
            }

            // 添加随机旋转角度，制造堆叠感
            discardPile.push({ card: card, rotation: (Math.random() * 60) - 30 });

            // 变色逻辑
            if (card.color !== 'black') {
                currentColor = card.color;
            } else {
                currentColor = data.wildColor || 'red';
            }

            if (player.hand.length === 0) {
                io.emit('gameOver', player.name);
                gameStarted = false;
                players = [];
                hostId = null;
                return;
            }

            if (player.hand.length === 1) {
                io.emit('toast', `⚠️ ${player.name} UNO!!`);
            }

            // 功能牌处理
            let skip = false;
            if (card.value === 'skip') skip = true;
            if (card.value === 'reverse') {
                if (players.length === 2) skip = true;
                else direction *= -1;
            }
            if (card.value === '+2') {
                nextTurn();
                const victim = players[turnIndex];
                for(let i=0; i<2; i++) {
                    if (drawPile.length === 0) refillDrawPile();
                    if (drawPile.length > 0) {
                        const drawnItem = drawPile.pop();
                        victim.hand.push(drawnItem.card);
                    }
                }
                skip = true;
            }
            if (card.value === '+4') {
                nextTurn();
                const victim = players[turnIndex];
                for(let i=0; i<4; i++) {
                    if (drawPile.length === 0) refillDrawPile();
                    if (drawPile.length > 0) {
                        const drawnItem = drawPile.pop();
                        victim.hand.push(drawnItem.card);
                    }
                }
                skip = true;
            }

            nextTurn();
            if (skip) nextTurn();

            updateGame();
        }
    });

    // 触发广告
    socket.on('triggerAd', () => {
        // 只有房主可以触发
        if (socket.id !== hostId) return;

        // 广播所有玩家跳转
        io.emit('adRedirect', 'https://www.baidu.com');
    });

    socket.on('disconnect', () => {
        players = players.filter(p => p.id !== socket.id);
        if (socket.id === hostId && players.length > 0) {
            hostId = players[0].id; // 移交房主
        }
        if (players.length === 0) {
            gameStarted = false;
            discardPile = [];
        }
        io.emit('lobbyUpdate', { players: players.map(p => ({name:p.name, isHost:p.id===hostId})) });
    });
});

server.listen(3000, () => console.log('Server running on port 3000'));