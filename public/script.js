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

    // 3. 渲染弃牌堆 (Visual Stack)
    renderDiscardPile(state.pile);

    // 4. 渲染对手
    const oppContainer = document.getElementById('opponents-container');
    oppContainer.innerHTML = '';
    state.players.forEach(p => {
        if (p.id === socket.id) return;
        const div = document.createElement('div');
        div.className = `opponent ${p.id === state.currentPlayerId ? 'active' : ''}`;
        div.innerHTML = `<b>${p.name}</b><br>🎴 ${p.cardCount}`;
        oppContainer.appendChild(div);
    });

    // 5. 渲染我的手牌
    const handDiv = document.getElementById('my-hand');
    handDiv.innerHTML = '';
    state.myHand.forEach((card, idx) => {
        const el = createCardEl(card);
        el.onclick = () => tryPlay(idx, card);
        handDiv.appendChild(el);
    });
});

socket.on('gameOver', (winner) => {
    alert(`🎉 游戏结束！获胜者是: ${winner}`);
    location.reload();
});

// --- 游戏操作 ---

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
    el.setAttribute('data-c', card.color);

    let display = card.value;
    if (card.value === 'skip') display = '🚫';
    if (card.value === 'reverse') display = '⇄';
    if (card.value === '+2') display = '+2';
    if (card.value === 'wild') display = '🌈';
    if (card.value === '+4') display = '+4';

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