/* 联机网络配置（默认值）。
 * 部署时 scripts/build-site.sh 会用环境变量重新生成本文件：
 *   TURN_URL / TURN_USERNAME / TURN_PASSWORD
 *   PEER_HOST / PEER_PORT / PEER_PATH / PEER_KEY / PEER_SECURE
 * 本地默认只用 STUN；跨运营商/对称 NAT 需要配置 TURN。
 */
window.DW_NET = window.DW_NET || {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ],
};
