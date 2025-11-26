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
let discardPile = []; // 结构: { card: {color, value}, rotation: 12 }
let turnIndex = 0;
let direction = 1;
let gameStarted = false;
let currentColor = '';
let hostId = null; // 房主ID

const COLORS = ['red', 'yellow', 'green', 'blue'];
const VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', '+2'];
const WILD_VALUES = ['wild', '+4'];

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
    return d.sort(() => Math.random() - 0.5);
}

// 检查出牌合法性
function isPlayable(card, topObj, currentClr) {
    if (card.color === 'black') return true;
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
            isMyTurn: p.id === players[turnIndex].id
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
        while(firstCard.color === 'black') {
            deck.unshift(firstCard);
            deck.sort(() => Math.random() - 0.5);
            firstCard = deck.pop();
        }
        discardPile = [{ card: firstCard, rotation: (Math.random()*40)-20 }];
        currentColor = firstCard.color;

        players.forEach(p => p.hand = deck.splice(0, 7));
        turnIndex = 0;
        direction = 1;
        gameStarted = true;
        updateGame("游戏开始！");
    });

    // 摸牌逻辑 (含自动跳过)
    socket.on('drawCard', () => {
        if (!gameStarted || players[turnIndex].id !== socket.id) return;

        if (deck.length === 0) {
            // 简单重洗
            if (discardPile.length > 1) {
                const top = discardPile.pop();
                deck = discardPile.map(p => p.card).sort(() => Math.random() - 0.5);
                discardPile = [top];
                io.emit('toast', "牌堆洗牌完毕");
            } else {
                io.emit('toast', "无牌可摸，跳过");
                nextTurn();
                updateGame();
                return;
            }
        }

        const newCard = deck.pop();
        const player = players.find(p => p.id === socket.id);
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
                for(let i=0; i<2; i++) if(deck.length) victim.hand.push(deck.pop());
                skip = true;
            }
            if (card.value === '+4') {
                nextTurn();
                const victim = players[turnIndex];
                for(let i=0; i<4; i++) if(deck.length) victim.hand.push(deck.pop());
                skip = true;
            }

            nextTurn();
            if (skip) nextTurn();

            updateGame();
        }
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