require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const express = require('express');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers
} = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json({ limit: '35mb' }));

const PORT = Number(process.env.ZAP_PORT || 3001);
const ZAP_SECRET = process.env.ZAP_SECRET || '5800991m@Mm12345';
const AUTH_DIR = path.join(__dirname, 'auth_info');

let sock = null;
let currentQrDataUrl = null;
let connectionStatus = 'iniciando';
let connectedNumber = null;
let reconnectTimer = null;

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (ZAP_SECRET && token !== ZAP_SECRET) {
    return res.status(401).json({ success: false, error: 'Token inválido' });
  }
  next();
}

async function startWhatsApp() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  try {
    if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (_) {}

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: Browsers.macOS('ManeCargo ERP'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      keepAliveIntervalMs: 25000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          currentQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 300 });
          connectionStatus = 'qr';
          console.log('📱 [MOTOR ZAP] Novo QR Code gerado! Aguardando leitura no painel...');
        } catch (errQr) {
          console.error('❌ [MOTOR ZAP] Erro ao converter QR:', errQr.message);
        }
      }

      if (connection === 'open') {
        currentQrDataUrl = null;
        connectionStatus = 'conectado';
        connectedNumber = sock.user && sock.user.id ? sock.user.id.split(':')[0] : 'Conectado';
        console.log(`✅ [MOTOR ZAP] WhatsApp conectado permanentemente (${connectedNumber})!`);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
          ? lastDisconnect.error.output.statusCode
          : 0;

        const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        connectionStatus = isLoggedOut ? 'desconectado' : 'reconectando';
        connectedNumber = null;

        if (isLoggedOut) {
          console.warn('⚠️ [MOTOR ZAP] Sessão encerrada pelo aparelho. Limpando auth_info e gerando novo QR...');
          currentQrDataUrl = null;
          try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (_) {}
          reconnectTimer = setTimeout(startWhatsApp, 2000);
        } else {
          const delay = statusCode === DisconnectReason.restartRequired ? 1500 : 4000;
          console.log(`🔄 [MOTOR ZAP] Conexão oscilou (código ${statusCode}). Reconectando automaticamente em ${delay}ms...`);
          reconnectTimer = setTimeout(startWhatsApp, delay);
        }
      }
    });
  } catch (err) {
    connectionStatus = 'erro';
    console.error('❌ [MOTOR ZAP] Falha ao iniciar socket:', err.message);
    reconnectTimer = setTimeout(startWhatsApp, 5000);
  }
}

async function resolveJid(rawPhone) {
  let clean = String(rawPhone || '').replace(/\D/g, '');
  if (!clean) return null;
  if ((clean.length === 10 || clean.length === 11) && !clean.startsWith('55') && !clean.startsWith('351') && !clean.startsWith('245')) {
    clean = '55' + clean;
  }
  const defaultJid = `${clean}@s.whatsapp.net`;
  try {
    const [check] = await sock.onWhatsApp(clean);
    if (check && check.exists && check.jid) return check.jid;
  } catch (_) {}
  return defaultJid;
}

app.get('/api/status', authMiddleware, (req, res) => {
  if (connectionStatus === 'conectado' && sock && sock.user) {
    return res.json({
      success: true,
      status: 'conectado',
      number: connectedNumber,
      msg: `WhatsApp Ativo (${connectedNumber})`
    });
  }
  if (currentQrDataUrl) {
    return res.json({
      success: true,
      status: 'qr',
      qr: currentQrDataUrl,
      msg: 'Escaneie o QR Code com o WhatsApp da Mané Cargo.'
    });
  }
  return res.json({
    success: true,
    status: connectionStatus,
    msg: 'Iniciando conexão com o WhatsApp... Aguarde 3 segundos e clique novamente.'
  });
});

app.post('/api/enviar', authMiddleware, async (req, res) => {
  if (connectionStatus !== 'conectado' || !sock || !sock.user) {
    return res.status(503).json({
      success: false,
      error: 'WhatsApp ainda não conectado. Escaneie o QR Code no painel administrativo.'
    });
  }

  const { numero, tipo, texto, arquivoBase64, arquivoPath, fileName, mimetype, legenda } = req.body;
  const jid = await resolveJid(numero);
  if (!jid) {
    return res.status(400).json({ success: false, error: 'Número de telefone inválido.' });
  }

  try {
    if (tipo === 'video' && (arquivoPath || arquivoBase64)) {
      const mediaSource = (arquivoPath && fs.existsSync(arquivoPath))
        ? { url: arquivoPath }
        : Buffer.from(arquivoBase64, 'base64');
      try {
        await sock.sendMessage(jid, {
          video: mediaSource,
          mimetype: 'video/mp4',
          caption: legenda || texto || ''
        });
      } catch (videoSendErr) {
        console.warn('⚠️ [MOTOR ZAP] Fallback envio de vídeo como documento:', videoSendErr.message);
        await sock.sendMessage(jid, {
          document: mediaSource,
          mimetype: mimetype || 'video/mp4',
          fileName: fileName || 'Video_ManeCargo.mp4',
          caption: legenda || texto || ''
        });
      }
    } else if (tipo === 'documento' && arquivoBase64) {
      const buffer = Buffer.from(arquivoBase64, 'base64');
      await sock.sendMessage(jid, {
        document: buffer,
        mimetype: mimetype || 'application/pdf',
        fileName: fileName || 'Documento_ManeCargo.pdf',
        caption: legenda || texto || ''
      });
    } else {
      await sock.sendMessage(jid, { text: texto || legenda || '' });
    }
    return res.json({ success: true, jid });
  } catch (err) {
    console.error('❌ [MOTOR ZAP] Erro ao enviar mensagem:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`🚀 [MOTOR ZAP] Microserviço WhatsApp 24/7 rodando na porta ${PORT}`);
  startWhatsApp();
});
