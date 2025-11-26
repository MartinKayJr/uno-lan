const socket = io();
let myHand = [];
let pendingCardIndex = null; // 待处理的万能牌

// --- 界面逻辑 ---
function joinGame() {
    const name = document.getElementById('username').value.trim();
    if (name) {
        socket.emit('joinGame', name);
        document.getElementById('login-area').style.display = 'none';
        document.getElementById('waiting-area').style.display = 'block';
    }
}

function startGame() {
    socket.emit('startGame');
}

function toggleRules() {
    const el = document.getElementById('rule-modal');
    el.style.display = el.style.display === 'flex' ? 'none' : 'flex';
}

function showToast(msg) {
    const t = document.getElementById('toast');
    t.innerText = msg;
    t.style.display = 'block';
    setTimeout(() => t.style.display = 'none', 3000);
}

// --- Socket 监听 ---
socket.on('toast', (msg) => showToast(msg));

socket.on('lobbyUpdate', (data) => {
    const list = document.getElementById('player-list');
    list.innerHTML = data.players.map(p => `<li>${p.name} ${p.isHost ? '👑' : ''}</li>`).join('');

    // 只有房主显示开始按钮
    if (data.isHost) {
        document.getElementById('start-btn').style.display = 'inline-block';
    }
});

socket.on('gameState', (state) => {
    if (!state.gameStarted) return;

    // 1. 切换界面
    document.getElementById('lobby-screen').style.display = 'none';
    document.getElementById('game-screen').style.display = 'flex';

    // 2. 更新状态指示
    const isMyTurn = state.isMyTurn;
    document.body.className = isMyTurn ? 'my-turn' : '';
    document.getElementById('turn-msg').innerText = isMyTurn ? "👉 轮到你了！" : `等待 ${state.players.find(p=>p.id===state.currentPlayerId).name} 出牌...`;

    const clrBox = document.getElementById('current-color-box');
    clrBox.style.backgroundColor = getCssColor(state.currentColor);

    if (state.msg.text) showToast(state.msg.text);

    // 3. 渲染摸牌堆
    renderDrawPile(state.drawPile);

    // 4. 渲染弃牌堆 (Visual Stack)
    renderDiscardPile(state.pile);

    // 5. 渲染对手
    const oppContainer = document.getElementById('opponents-container');
    oppContainer.innerHTML = '';
    state.players.forEach(p => {
        if (p.id === socket.id) return;
        const div = document.createElement('div');
        div.className = `opponent ${p.id === state.currentPlayerId ? 'active' : ''}`;
        div.innerHTML = `<b>${p.name}</b><br>🎴 ${p.cardCount}`;
        oppContainer.appendChild(div);
    });

    // 6. 渲染我的手牌
    renderMyHand(state.myHand);
});

// 渲染手牌（检测新牌并添加动画）
let previousHandSize = 0;
function renderMyHand(newHand) {
    const handDiv = document.getElementById('my-hand');
    const currentHandSize = handDiv.children.length;

    // 检测是否有新牌加入
    const cardsAdded = newHand.length - previousHandSize;

    if (cardsAdded > 0 && previousHandSize > 0) {
        // 有新牌加入，添加飞入动画
        animateCardsReceived(cardsAdded, () => {
            renderHandStatic(newHand, true); // 高亮新牌
        });
    } else {
        // 没有新牌或初始状态，直接渲染
        renderHandStatic(newHand, false);
    }

    previousHandSize = newHand.length;
}

// 静态渲染手牌
function renderHandStatic(hand, highlightNew = false) {
    const handDiv = document.getElementById('my-hand');
    const oldCount = handDiv.children.length;
    handDiv.innerHTML = '';

    hand.forEach((card, idx) => {
        const el = createCardEl(card);
        el.onclick = () => tryPlay(idx, card);

        // 新牌添加弹跳入场动画
        if (highlightNew && idx >= oldCount) {
            el.classList.add('card-new');
            setTimeout(() => el.classList.remove('card-new'), 500);
        }

        handDiv.appendChild(el);
    });
}

// 动画：牌从摸牌堆飞到手牌
let lastMessageWasBananaTrap = false;

function animateCardsReceived(count, callback) {
    const drawPile = document.getElementById('draw-pile');
    const handContainer = document.getElementById('my-hand-container');

    if (!drawPile || !handContainer) {
        callback();
        return;
    }

    const drawRect = drawPile.getBoundingClientRect();
    const handRect = handContainer.getBoundingClientRect();

    // 检测是否是香蕉陷阱（罚牌4张）或+2/+4罚牌
    const isPenalty = count >= 2;
    const cardClass = isPenalty ? 'card back card-flying card-penalty' : 'card back card-flying';

    // 创建临时动画牌
    for (let i = 0; i < count; i++) {
        setTimeout(() => {
            const tempCard = document.createElement('div');
            tempCard.className = cardClass;
            tempCard.style.position = 'fixed';
            tempCard.style.left = drawRect.left + 'px';
            tempCard.style.top = drawRect.top + 'px';
            tempCard.style.zIndex = '1000';
            document.body.appendChild(tempCard);

            // 罚牌效果：摇晃并变红
            if (isPenalty) {
                tempCard.style.border = '3px solid #e74c3c';
                tempCard.style.boxShadow = '0 0 20px rgba(231, 76, 60, 0.8)';
            }

            // 触发动画
            setTimeout(() => {
                const duration = isPenalty ? 0.7 : 0.6;
                const rotation = isPenalty ? 1080 : 720; // 罚牌转得更多
                tempCard.style.transition = `all ${duration}s cubic-bezier(0.34, 1.56, 0.64, 1)`;
                tempCard.style.left = handRect.left + handRect.width / 2 - 40 + (Math.random() - 0.5) * 50 + 'px';
                tempCard.style.top = handRect.top + handRect.height / 2 - 60 + (Math.random() - 0.5) * 30 + 'px';
                tempCard.style.transform = `rotate(${rotation}deg) scale(0.8)`;
                tempCard.style.opacity = '0';
            }, 10);

            // 动画结束后移除临时牌并更新手牌
            setTimeout(() => {
                tempCard.remove();
                if (i === count - 1) {
                    callback();
                }
            }, isPenalty ? 750 : 650);
        }, i * (isPenalty ? 120 : 150)); // 罚牌飞得更快
    }
}

socket.on('gameOver', (winner) => {
    alert(`🎉 游戏结束！获胜者是: ${winner}`);
    location.reload();
});

// --- 游戏操作 ---

function renderDrawPile(drawPile) {
    const container = document.getElementById('draw-pile');
    container.innerHTML = '';

    if (!drawPile || drawPile.length === 0) return;

    // 渲染所有牌（从底部到顶部），3D侧面视图
    drawPile.forEach((item, index) => {
        let el;

        if (item.isUsedBanana) {
            // 被使用的香蕉牌正面朝上，显示香蕉图标
            el = document.createElement('div');
            el.className = 'card draw-pile-card';
            el.setAttribute('data-c', 'banana');
            el.innerHTML = '<span>🍌</span>';
        } else {
            // 普通牌或未使用的香蕉牌，都背面朝下
            el = document.createElement('div');
            el.className = 'card back draw-pile-card';
        }

        // 等轴测视图：牌是垂直的，但视角让我们能看到顶、前、右三面
        // 使用标准等轴测角度
        const offsetZ = index * 3.5; // Z轴厚度堆叠，增加间距让轮廓清晰

        el.style.transform = `
            rotateX(30deg)
            rotateY(-45deg)
            translateZ(${offsetZ}px)
        `;
        el.style.zIndex = index;

        container.appendChild(el);
    });
}

function renderDiscardPile(pileData) {
    const container = document.getElementById('discard-area');
    container.innerHTML = '';

    // 渲染最近的几张牌，形成堆叠效果
    pileData.forEach((item, index) => {
        const el = createCardEl(item.card);
        el.classList.add('pile-card');
        // 应用旋转角度
        el.style.transform = `rotate(${item.rotation}deg)`;
        el.style.zIndex = index; // 越后的在越上面
        container.appendChild(el);
    });
}

function createCardEl(card) {
    const el = document.createElement('div');
    el.className = 'card';

    // 香蕉牌使用特殊颜色
    if (card.value === 'banana') {
        el.setAttribute('data-c', 'banana');
    } else {
        el.setAttribute('data-c', card.color);
    }

    let display = card.value;
    if (card.value === 'skip') display = '🚫';
    if (card.value === 'reverse') display = '⇄';
    if (card.value === '+2') display = '+2';
    if (card.value === 'wild') display = '🌈';
    if (card.value === '+4') display = '+4';
    if (card.value === 'banana') display = '🍌';

    el.innerHTML = `<span>${display}</span>`;
    return el;
}

function getCssColor(name) {
    const map = { red:'#e74c3c', blue:'#3498db', green:'#2ecc71', yellow:'#f1c40f', black:'#333' };
    return map[name] || name;
}

function tryPlay(index, card) {
    if (card.color === 'black') {
        pendingCardIndex = index;
        document.getElementById('color-modal').style.display = 'flex';
    } else {
        socket.emit('playCard', { index });
    }
}

function pickColor(c) {
    document.getElementById('color-modal').style.display = 'none';
    if (pendingCardIndex !== null) {
        socket.emit('playCard', { index: pendingCardIndex, wildColor: c });
        pendingCardIndex = null;
    }
}

function drawCard() {
    socket.emit('drawCard');
}

// 触发广告
function triggerAd() {
    socket.emit('triggerAd');
}

// 监听广告跳转
socket.on('adRedirect', (url) => {
    window.location.href = url;
});