// 应用组装层：把信令、P2P 连接、聊天/文件 UI 串起来。
//
// 各模块自己不知道彼此：
//   controllers/session.js   一条信令连接的生命周期（含「已被取代」守卫）
//   controllers/password.js  房间密码弹窗与缓存
//   controllers/peers.js     peer 集合与建连策略
//   controllers/chat.js      发消息
//   controllers/files.js     文件发送编排
//   controllers/nickname.js  昵称
// 这里只负责按顺序装配，以及在「信令重建」时把 P2P 连接也重建一遍。

import { addTurnServers } from './rtc/config.js';
import { isMobile } from './core/utils.js';
import { toast } from './ui/toast.js';
import { createChatView } from './ui/chat-view.js';
import { createUserListView } from './ui/user-list.js';
import { createFileSendDialog } from './ui/file-send-dialog.js';
import { bindFileIntake } from './ui/file-drop.js';
import { RoomSession } from './controllers/session.js';
import { createPasswordGate } from './controllers/password.js';
import { createPeerManager } from './controllers/peers.js';
import { createChatController } from './controllers/chat.js';
import { createFileController } from './controllers/files.js';
import { createNicknameController } from './controllers/nickname.js';
import { roomIdFromPath } from './core/utils.js';

export class App {
  constructor() {
    this.roomId = roomIdFromPath();
    this.session = null;
    this.peers = null;
    this.chat = null;
    this.nickname = null;
    this.password = null;
    this.files = null;
    this.chatView = null;
    this.userListView = null;
  }

  start() {
    if (!window.RTCPeerConnection) {
      this.#unsupported();
      return;
    }

    // resolveName 由 chat 控制器在 start 结束后才被调用，这里用闭包延迟取值
    this.chatView = createChatView({
      resolveName: (uid) => this.chat.resolveName(uid),
      selfId: () => this.selfId,
    });
    this.userListView = createUserListView({
      getPeers: () => this.peers?.getPeers() ?? [],
    });

    this.nickname = createNicknameController({
      signal: (payload) => this.session?.send(payload) ?? false,
      getSelfId: () => this.selfId,
      onChanged: (name) => {
        this.peers?.setNickname(name);
        this.userListView.render();
      },
    });

    this.peers = createPeerManager({
      signalTo: (id, type, data) => this.session?.signalTo(id, type, data),
      getSelfId: () => this.selfId,
      chat: this.chatView,
      ui: { render: () => this.userListView.render() },
      onFileReceived: (peer, file) => {
        if (file) toast(`收到来自 ${peer.displayName} 的文件：${file.name}`, 'ok', 4000);
      },
      onReceiveComplete: (peer) => toast(`已收到来自 ${peer.displayName} 的文件`, 'ok'),
      onFileError: (peer, reason) => toast(`${peer.displayName}：${reason}`, 'error', 6000),
    });

    this.chat = createChatController({
      chatView: this.chatView,
      getPeers: () => this.peers.getPeers(),
      getSelfId: () => this.selfId,
      getNickname: () => this.nickname.current,
    });

    const fileDialog = createFileSendDialog({
      getPeers: () => this.peers.getPeers(),
      selfId: () => this.selfId,
      chat: this.chatView,
      onSend: (targets, file, onProgress) => this.files.sendFileTo(targets, file, onProgress),
      onCancel: () => this.files.cancelAll(),
    });

    this.files = createFileController({
      getPeers: () => this.peers.getPeers(),
      chatView: this.chatView,
      fileDialog,
    });

    this.password = createPasswordGate({
      roomId: this.roomId,
      onEnter: (hash) => this.#enterRoom(hash),
      onLeaveRoom: () => this.#leaveRoom(),
    });

    this.chat.bind();
    this.nickname.bind();
    this.password.bind();
    bindFileIntake({ onFile: (file) => this.files.promptSendFile(file) });
    this.#bindMobileControls();

    this.password.boot();
  }

  get selfId() {
    return this.session?.selfId ?? null;
  }

  submitRoomPassword() {
    this.password.submit?.();
  }

  saveNickname() {
    this.nickname.save();
  }

  // ---------- 信令生命周期 ----------

  #enterRoom(passwordHash) {
    this.#leaveRoom({ render: false });
    const session = new RoomSession({
      roomId: this.roomId,
      roomPassword: passwordHash,
      handlers: {
        open: () => {},
        reconnected: () => toast('已重新连接', 'ok'),
        register: (data) => this.#onRegister(data),
        roomInfo: (list) => this.peers.onRoomInfo(list),
        joined: () => this.peers.connectMissingPeers(),
        candidate: (data) => this.peers.onCandidate(data),
        offer: (data) => this.peers.onOffer(data),
        answer: (data) => this.peers.onAnswer(data),
        nicknameUpdated: (data) => this.peers.onNicknameUpdated(data),
        close: () => {
          if (session.everConnected) {
            toast('与服务器的连接中断，正在重连...', 'warn', 4000);
          }
          this.peers.dropAll();
        },
      },
    });
    this.session = session;
    session.connect();
  }

  #leaveRoom({ render = true } = {}) {
    if (this.session) {
      this.session.dispose();
      this.session = null;
    }
    this.peers?.dropAll();
    if (render) this.userListView.render();
  }

  #onRegister(data) {
    // 带了房间号但服务端没认下来 => 密码错误
    if (this.roomId && data.roomId !== this.roomId) {
      this.password.reject();
      return;
    }
    addTurnServers(data.turns);
    this.peers.ensureSelfPeer();
    this.nickname.announce();
  }

  // ---------- 移动端 ----------

  #bindMobileControls() {
    const toggle = () => document.body.classList.toggle('show-users');
    document.querySelector('.toggle-users-btn')?.addEventListener('click', toggle);
    document.querySelector('.mobile-overlay')?.addEventListener('click', toggle);
    if (isMobile()) {
      document.body.classList.remove('show-users');
    }
  }

  #unsupported() {
    const chatBox = document.querySelector('.chat-wrapper');
    if (!chatBox) return;
    const item = document.createElement('div');
    item.className = 'chat-item';
    item.innerHTML = '<div class="chat-item_user system">系统 :</div>'
      + '<div class="chat-item_content system-content"><pre>您的浏览器不支持 WebRTC，请使用 Chrome、Firefox、Safari 等现代浏览器访问。</pre></div>';
    chatBox.appendChild(item);
  }
}
