require('dotenv').config();
const { GoogleGenerativeAI } = require("@google/generative-ai");
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const nodemailer = require('nodemailer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const cors = require('cors');
const xss = require('xss-clean');
const MercadoPagoConfig = require('mercadopago').MercadoPagoConfig;
const Payment = require('mercadopago').Payment;
const Preference = require('mercadopago').Preference;
const cron = require('node-cron');
const path = require('path');
const SQLiteStore = require('connect-sqlite3')(session);
const db = require('./database');
const fs = require('fs');
const webpush = require('web-push');
const ExcelJS = require('exceljs');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
const PDFDocument = require('pdfkit');

ffmpeg.setFfmpegPath(ffmpegInstaller.path);

// ==============================================================
// 💾 CONFIGURAÇÃO DO DISCO PERMANENTE (RENDER E LOCAL)
// ==============================================================
const isRender = process.env.RENDER || fs.existsSync('/data');
const discoPermanente = isRender ? '/data' : __dirname;

const dbPath = path.join(discoPermanente, 'manecargo_v1.db');
const authPath = path.join(discoPermanente, 'sessao_zap_nova');
const backupsPath = path.join(discoPermanente, 'backups');

if (!fs.existsSync(backupsPath)) {
    fs.mkdirSync(backupsPath, { recursive: true });
}

db.run("ALTER TABLE orders ADD COLUMN volumes INTEGER DEFAULT 1", () => {});
const app = express();
// ==========================================================
// 🛡️ TRAVA ANTI-CRASH GLOBAL (EVITA O ERRO 502 BAD GATEWAY)
// ==========================================================
process.on('uncaughtException', (err) => {
    console.error('🚨 [SISTEMA] Erro não capturado evitado:', err);
});

process.on('unhandledRejection', (reason) => {
    console.error('🚨 [SISTEMA] Promessa rejeitada evitada:', reason);
});
app.use(xss());
// static protegido após middlewares de sessão
// 🛡️ 1. PROTEÇÃO CORS (Bloqueia sites de terceiros acessando sua API)
app.use(cors({
    // CORRETO:
origin: process.env.NODE_ENV === 'production'
    ? (process.env.BASE_URL ? [process.env.BASE_URL, (process.env.BASE_URL || 'https://manecargo.com')] : true)
    : '*',
    credentials: true
}));
// ⚡ 2. COMPRESSÃO DE DADOS (Deixa o sistema mais rápido, gasta menos banda)
app.use(compression({
    filter: (req, res) => {
        if (req.headers['x-no-compression']) return false;
        // Não tenta comprimir vídeos ou imagens para não gastar CPU do Render
        if (req.url.includes('/uploads/')) return false;
        return compression.filter(req, res);
    }
}));
// =======================================================
// 🛡️ SEGURANÇA (HELMET)
// =======================================================
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdnjs.cloudflare.com", "https://unpkg.com", "https://cdn.jsdelivr.net"],
            scriptSrcAttr: ["'unsafe-inline'"],
            connectSrc: ["'self'", "https://api.google.com", "https://unpkg.com", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:", "https:", "https://ui-avatars.com"],
            mediaSrc: ["'self'", "blob:", "data:", "https:"],
            workerSrc: ["'self'", "blob:"]
        }
    }
}));

// ==========================================
// 🛡️ PROTEÇÃO CONTRA ATAQUES (RATE LIMITERS)
// ==========================================
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1500,
    message: { success: false, msg: "⚠️ Muitas requisições. Sistema de segurança ativado. Aguarde alguns minutos." }
});
app.use(generalLimiter);

const authLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    skipSuccessfulRequests: true,
    message: { success: false, msg: "🚫 Muitas tentativas de acesso. Tente novamente em 1 hora." }
});

app.use('/api/user/register', authLimiter);
app.use('/api/user/login', authLimiter);
app.use('/api/admin/register-client', authLimiter);
app.use('/api/login', authLimiter);
app.use('/api/register', authLimiter);
app.use('/api/recover-password', authLimiter);

let clientZap = null;

function normalizarTelefoneZap(rawPhone) {
    let clean = String(rawPhone || '').replace(/\D/g, '');
    if (!clean || clean.length < 8) return '';
    if ((clean.length === 10 || clean.length === 11) && !/^(55|245|351)/.test(clean)) {
        clean = '55' + clean;
    }
    return clean;
}

function getAdminZapNumber(cb) {
    db.get("SELECT value FROM company_settings WHERE key = 'admin_whatsapp'", [], (_e, row) => {
        const raw = row && row.value ? row.value : (process.env.ADMIN_WHATSAPP || '');
        cb(normalizarTelefoneZap(raw));
    });
}

function enfileirarZapTexto(numero, texto) {
    const cleanPhone = normalizarTelefoneZap(numero);
    if (!cleanPhone || !texto) return;
    db.run(
        "INSERT INTO zap_queue (numero, tipo, conteudo) VALUES (?, 'text', ?)",
        [cleanPhone, texto],
        (err) => {
            if (err) console.error('❌ [FILA ZAP] Erro ao enfileirar texto:', err.message);
            else console.log(`📨 [FILA ZAP] Mensagem enfileirada para ${cleanPhone}`);
        }
    );
}

function enfileirarZapAdmin(texto) {
    getAdminZapNumber((numAdmin) => {
        if (!numAdmin) {
            console.warn('⚠️ [FILA ZAP] Número do administrador (admin_whatsapp) não configurado.');
            return;
        }
        enfileirarZapTexto(numAdmin, texto);
    });
}

function enfileirarZapImagem(numero, base64Data, caption = '', filename = 'comprovante.jpg') {
    const cleanPhone = normalizarTelefoneZap(numero);
    if (!cleanPhone || !base64Data) return;
    const conteudo = JSON.stringify({
        data: base64Data,
        filename,
        mimetype: 'image/jpeg'
    });
    const opcoes = JSON.stringify({ caption });
    db.run(
        "INSERT INTO zap_queue (numero, tipo, conteudo, opcoes) VALUES (?, 'image', ?, ?)",
        [cleanPhone, conteudo, opcoes],
        (err) => {
            if (err) console.error('❌ [FILA ZAP] Erro ao enfileirar imagem:', err.message);
            else console.log(`🖼️ [FILA ZAP] Foto enfileirada para ${cleanPhone}`);
        }
    );
}


// Configuração de Notificações Push com fallback seguro
const vapidEmail = process.env.VAPID_EMAIL || process.env.EMAIL_USER || 'noreply@manecargo.local';
webpush.setVapidDetails(
    `mailto:${vapidEmail}`,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
);

// ==============================================================
// 🤖 PONTE DE COMUNICAÇÃO COM O NOVO MOTOR DO ZAP ISOLADO
// (Mantenha estas duas linhas no TOPO do arquivo, logo após os requires)
// ==============================================================
const ZAP_API_URL = (process.env.ZAP_API_URL || process.env.ZAP_MICROSERVICE_URL || (process.env.BASE_URL || 'https://manecargo.com')).trim().replace(/\/$/, '');
const ZAP_SECRET = (process.env.ZAP_SECRET || '').trim();

// ==============================================================
// FUNÇÃO DE ENVIO DE RECIBO VIP (COMPATÍVEL COM BAILEYS / API)
// ==============================================================
async function enviarReciboPDF(invoiceId) {
    const sql = `
        SELECT i.*, u.name as client_name, u.phone, u.document, u.email,
               b.box_code, b.products, b.amount as box_amount, b.lote, b.receiver_name, b.receiver_doc,
               o.weight, o.code as order_code, o.status as order_status, o.destino, u.country
        FROM invoices i
        JOIN users u ON i.client_id = u.id
        LEFT JOIN boxes b ON i.box_id = b.id
        LEFT JOIN orders o ON b.order_id = o.id
        WHERE i.id = ?
    `;

    db.all("SELECT key, value FROM company_settings", [], (errCfg, cfgRows) => {
        const cfg = {};
        if (!errCfg && Array.isArray(cfgRows)) {
            cfgRows.forEach(r => { cfg[r.key] = r.value; });
        }

    db.get(sql, [invoiceId], async (err, fatura) => {
        if (err || !fatura) return console.error("❌ Erro ao buscar dados para o recibo:", err);

        const doc = new PDFDocument({ size: 'A4', margin: 40 });
        let buffers = [];
        doc.on('data', buffers.push.bind(buffers));

        doc.on('end', async () => {
            const pdfData = Buffer.concat(buffers);
            const fileName = `Recibo_ManeCargo_${fatura.box_code || fatura.id}.pdf`;

            // ✅ CORRIGIDO: Removida a checagem do antigo 'clientZap'
            if (fatura.phone && ZAP_API_URL && /^https?:\/\//.test(ZAP_API_URL)) {
                let cleanPhone = fatura.phone.replace(/\D/g, '');
                const captionText = `Olá *${fatura.client_name.split(' ')[0]}*! O seu pagamento foi confirmado. Segue em anexo o seu recibo oficial da Mané Cargo. 📦✅`;
                const arquivoBase64 = pdfData.toString('base64');

                try {
                    const response = await fetch(`${ZAP_API_URL}/api/enviar`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${ZAP_SECRET}`
                        },
                        body: JSON.stringify({
                            numero: cleanPhone,
                            tipo: 'documento',
                            arquivoBase64: arquivoBase64,
                            fileName: fileName,
                            mimetype: 'application/pdf',
                            legenda: captionText
                        })
                    });

                    // ✅ CORRIGIDO: Leitura segura para evitar crash com HTML
                    const textResponse = await response.text();
                    try {
                        const resultado = JSON.parse(textResponse);
                        if (resultado.success) {
                            console.log(`📄 Recibo VIP enviado com sucesso via Zap API para ${fatura.client_name}`);
                        } else {
                            console.error(`⚠️ Zap API recusou o envio:`, resultado);
                        }
                    } catch (jsonErr) {
                        console.error("❌ O microserviço do Zap retornou HTML em vez de JSON. Verifique se o serviço Zap está online.");
                    }

                } catch (err) {
                    console.error("❌ Erro de conexão com a Zap API:", err.message);
                }
            } else {
                console.log(`⚠️ Cliente ${fatura.client_name} não possui telefone cadastrado.`);
            }
        });

        // Visual do PDF
        const azulOficial = '#0b4da2';
        const douradoLuxo = '#dfaf12';
        const vermelhoTotal = '#d32f2f';
        const cinzaClaro = '#f4f6f9';
        const textoEscuro = '#28425c';

        const nfVal = parseFloat(fatura.nf_amount) || 0;
        const freteVal = parseFloat(fatura.freight_amount) || parseFloat(fatura.amount) || 0;
        const totalVal = (freteVal + nfVal).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

        try {
            const logoPath = path.join(__dirname, 'public', 'logo.png');
            if (fs.existsSync(logoPath)) {
                doc.image(logoPath, 40, 40, { width: 65 });
            }
        } catch(e) {}

        doc.fillColor(azulOficial).fontSize(24).font('Helvetica-Bold').text((cfg.company_name || 'MANÉ CARGO').toUpperCase(), 115, 45, { letterSpacing: 1.5 });
        doc.fillColor(douradoLuxo).fontSize(9).font('Helvetica-Bold').text('AGÊNCIA DE LOGÍSTICA INTERNACIONAL', 115, 72);

        doc.fillColor('#695a5a').fontSize(8).font('Helvetica')
           .text('CNPJ: 21.633.368/0001-67', 0, 40, { align: 'right' })
           .text('BR: Av. Mister Hull, 5764 - Antônio Bezerra, Fortaleza/CE (60356-001)', { align: 'right' })
           .text('PT: R. 31 de Janeiro 1A, 2745-226 Queluz - Portugal', { align: 'right' })
           .text('GW: Rua Somec S/N (portão de Somec) - Bairro Militar, Bissau', { align: 'right' })
           .text('Tel/WhatsApp: +351 928 496 385 | +55 19 2849-6385', { align: 'right' })
           .text('E-mail: manecargo1@gmail.com', { align: 'right' });

        doc.moveTo(40, 110).lineTo(555, 110).lineWidth(2).strokeColor(cinzaClaro).stroke();

        doc.rect(40, 130, 515, 40).fill(azulOficial);
        doc.fillColor(douradoLuxo).fontSize(16).font('Helvetica-Bold').text('RECIBO DE ENCOMENDA', 55, 143);

        doc.fontSize(8).fillColor(douradoLuxo).text('Box Nº', 320, 138);
        doc.fontSize(11).fillColor('#fff').text(fatura.box_code || '1', 320, 148);

        doc.fontSize(8).fillColor(douradoLuxo).text('Ref', 390, 138);
        doc.fontSize(11).fillColor('#fff').text(fatura.order_code || '-', 390, 148);

        doc.fontSize(8).fillColor(douradoLuxo).text('Emissão', 460, 138);
        doc.fontSize(11).fillColor('#fff').text(new Date().toLocaleDateString('pt-BR'), 460, 148);

        const yCards = 190;
        const cardW = 165;

        function drawCard(x, title, rows) {
            doc.rect(x, yCards, cardW, 115).fill(cinzaClaro);
            doc.moveTo(x, yCards).lineTo(x + cardW, yCards).lineWidth(4).strokeColor(azulOficial).stroke();
            doc.fillColor(azulOficial).fontSize(10).font('Helvetica-Bold').text(title, x + 10, yCards + 12);

            let cy = yCards + 35;
            rows.forEach(r => {
                if (r.isAlert) {
                    doc.rect(x + 8, cy, cardW - 16, 40).fill('#fff3cd');
                    doc.fillColor(vermelhoTotal).fontSize(8).font('Helvetica-Bold').text(r.alertTitle, x + 12, cy + 6);
                    doc.fillColor('#856404').fontSize(8).font('Helvetica').text(r.alertText, x + 12, cy + 18);
                } else {
                    doc.fillColor('#666').fontSize(8).font('Helvetica-Bold').text(r.label, x + 10, cy);
                    doc.fillColor(textoEscuro).font('Helvetica-Bold').text(r.value, x + 10, cy, { align: 'right', width: cardW - 20 });
                    doc.moveTo(x + 10, cy + 12).lineTo(x + cardW - 10, cy + 12).lineWidth(0.5).dash(2, {space: 2}).strokeColor('#e1e8ed').stroke();
                    doc.undash();
                    cy += 18;
                }
            });
        }

        drawCard(40, 'DADOS DO CLIENTE', [
            { label: 'Nome:', value: fatura.client_name },
            { label: 'Telefone:', value: fatura.phone || '-' },
            { label: 'Documento:', value: fatura.document || '-' },
            { label: 'Email:', value: (fatura.email || '-').substring(0, 16) }
        ]);

        const probeDestPdf = `${fatura.destino || ''} ${fatura.country || ''}`.trim();
        const isPortugalPdf = /portugal|queluz|europa|lisboa|\bpt\b/i.test(probeDestPdf);
        const destinoPdfLabel = isPortugalPdf ? 'Portugal' : 'Guiné-Bissau';
        const tituloRetiradaPdf = isPortugalPdf ? 'RETIRADA EM PORTUGAL' : 'RETIRADA EM GUINÉ-BISSAU';
        const localRetiradaPdf = isPortugalPdf ? 'R. 31 de Janeiro 1A, Queluz' : 'Rua Somec S/N (portão Somec)';
        const bairroRetiradaPdf = isPortugalPdf ? '2745-226 Queluz - PT' : 'Bairro Militar - Bissau';
        const contatoRetiradaPdf = isPortugalPdf ? '+351 928 496 385' : '+245 / +351 928 496 385';

        drawCard(215, 'DADOS DO ENVIO', [
            { label: 'Destino:', value: destinoPdfLabel },
            { label: 'Ref. Encomenda:', value: fatura.order_code || '-' },
            { label: 'Peso:', value: `${fatura.weight || '0'} kg` },
            { label: 'Lote:', value: fatura.lote || 'Sem Lote' }
        ]);

        drawCard(390, tituloRetiradaPdf, [
            { label: 'Local:', value: localRetiradaPdf },
            { label: 'Bairro:', value: bairroRetiradaPdf },
            { label: 'Contato:', value: contatoRetiradaPdf },
            {
                isAlert: true,
                alertTitle: 'AUTORIZADO A RETIRAR:',
                alertText: `${fatura.receiver_name || 'O Próprio Cliente'} (${fatura.receiver_doc || '-'})`
            }
        ]);

        let yTab = 330;
        doc.rect(40, yTab, 515, 25).fill(azulOficial);
        doc.fillColor(douradoLuxo).fontSize(9).font('Helvetica-Bold')
           .text('DESCRIÇÃO DOS SERVIÇOS', 50, yTab + 8)
           .text('PESO', 380, yTab + 8)
           .text('VALOR', 480, yTab + 8, { align: 'right', width: 65 });

        yTab += 35;
        doc.fillColor(azulOficial).fontSize(10).font('Helvetica-Bold').text('Frete Aéreo/Marítimo Internacional', 50, yTab);
        doc.fillColor('#5c4242').fontSize(8).font('Helvetica').text(`Conteúdo: ${fatura.products || 'Diversos'}`, 50, yTab + 12);
        doc.fillColor(textoEscuro).fontSize(10).font('Helvetica-Bold').text(`${fatura.weight || '0'} kg`, 380, yTab + 5);
        doc.text(freteVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), 480, yTab + 5, { align: 'right', width: 65 });
        doc.moveTo(40, yTab + 25).lineTo(555, yTab + 25).lineWidth(1).strokeColor('#e1e8ed').stroke();

        if (nfVal > 0) {
            yTab += 35;
            doc.fillColor(azulOficial).fontSize(10).font('Helvetica-Bold').text('Taxa de Despacho / Nota Fiscal', 50, yTab);
            doc.fillColor('#5c4242').fontSize(8).font('Helvetica').text(`Impostos e taxas aduaneiras`, 50, yTab + 12);
            doc.fillColor(textoEscuro).fontSize(10).font('Helvetica-Bold').text(`-`, 380, yTab + 5);
            doc.text(nfVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), 480, yTab + 5, { align: 'right', width: 65 });
            doc.moveTo(40, yTab + 25).lineTo(555, yTab + 25).lineWidth(1).strokeColor('#e1e8ed').stroke();
        }

        yTab += 40;
        doc.rect(280, yTab, 275, 45).fill(vermelhoTotal);
        doc.fillColor('#fff').fontSize(12).font('Helvetica-Bold').text('TOTAL A PAGAR:', 300, yTab + 16);
        doc.fontSize(18).text(totalVal, 410, yTab + 13, { align: 'right', width: 125 });

        yTab += 100;
        doc.fillColor('#886e6e').fontSize(9).font('Helvetica-Oblique').text('Declaro que os itens acima listados foram conferidos na minha presença.\nA Mané Cargo não se responsabiliza por itens não conferidos no local da retirada.', 40, yTab, { align: 'center', width: 515 });

        yTab += 60;
        doc.moveTo(80, yTab).lineTo(260, yTab).strokeColor(textoEscuro).stroke();
        doc.moveTo(335, yTab).lineTo(515, yTab).stroke();

        doc.fillColor(textoEscuro).fontSize(9).font('Helvetica-Bold')
           .text('MANÉ CARGO LOGÍSTICA', 80, yTab + 5, { width: 180, align: 'center' })
           .text('ASSINATURA DO CLIENTE', 335, yTab + 5, { width: 180, align: 'center' });

        const statusStr = String(fatura.status || '').toLowerCase();
        const isPaid = (statusStr === 'pago' || statusStr === 'paid' || statusStr === 'approved' || fatura.is_paid == 1);

        const stampText = isPaid ? 'PAGO' : 'PENDENTE';
        const stampColor = isPaid ? '#28a745' : '#dc3545';

        doc.save();
        doc.fillOpacity(0.3);
        doc.strokeOpacity(0.3);
        doc.translate(doc.page.width / 2, doc.page.height / 2);
        doc.rotate(-35);
        doc.fontSize(130).fillColor(stampColor).font('Helvetica-Bold').text(stampText, -300, -70, { align: 'center', width: 600 });
        doc.lineWidth(10).strokeColor(stampColor);
        doc.rect(-190, -85, 380, 155).stroke();
        doc.restore();

        doc.on('end', async () => {
            try {
                if (fatura.email && process.env.EMAIL_USER && process.env.EMAIL_PASS) {
                    const pdfBuffer = Buffer.concat(buffers);
                    const fileNamePdf = `Recibo_ManeCargo_${fatura.box_code || fatura.id}.pdf`;
                    const portalUrl = process.env.BASE_URL || 'https://manecargo.com';
                    await transporter.sendMail({
                        from: `"Mané Cargo Logística" <${process.env.EMAIL_USER}>`,
                        to: fatura.email,
                        subject: `✅ Pagamento Confirmado — Recibo Oficial #${fatura.box_code || fatura.id}`,
                        html: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
                            <div style="background: #0b4da2; padding: 20px; text-align: center;">
                                <h1 style="color: #f5c518; margin: 0; font-size: 22px;">MANÉ CARGO</h1>
                                <p style="color: #fff; font-size: 11px; margin: 4px 0 0;">LOGÍSTICA INTERNACIONAL</p>
                            </div>
                            <div style="padding: 25px; background: #fff; color: #1e293b;">
                                <h2 style="color: #0b4da2; margin-top: 0;">Pagamento Confirmado!</h2>
                                <p style="font-size: 15px; line-height: 1.6;">Olá <strong>${fatura.client_name}</strong>,</p>
                                <p style="font-size: 15px; line-height: 1.6;">Confirmamos o pagamento da sua fatura referente ao Box <strong>#${fatura.box_code || fatura.id}</strong>. O seu recibo oficial está anexado neste e-mail em PDF.</p>
                                <div style="margin-top: 20px;">
                                    <a href="${portalUrl}" style="background: #059669; color: #fff; padding: 12px 22px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Acessar Painel Mané Cargo</a>
                                </div>
                            </div>
                        </div>`,
                        attachments: [{ filename: fileNamePdf, content: pdfBuffer, contentType: 'application/pdf' }]
                    });
                    console.log(`📧 Recibo PDF enviado por Gmail para ${fatura.email}`);
                }
            } catch (mailPdfErr) {
                console.error('❌ Erro ao enviar recibo PDF por Gmail:', mailPdfErr.message);
            }
        });

        doc.end();
    });
    });
}

// ARMAZENAMENTO DE ARQUIVOS
const uploadsFolder = path.join(discoPermanente, 'uploads');
const videosFolder = path.join(uploadsFolder, 'videos');

if (!fs.existsSync(uploadsFolder)) fs.mkdirSync(uploadsFolder, { recursive: true });
if (!fs.existsSync(videosFolder)) fs.mkdirSync(videosFolder, { recursive: true });

app.use('/uploads/receipts', (req, res, next) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).send('Não autorizado.');
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (['admin', 'employee'].includes(req.session.role)) return next();
    let rawPath = '';
    try { rawPath = decodeURIComponent(req.path || ''); } catch (_) { return res.status(400).send('Caminho inválido.'); }
    const fname = path.basename(rawPath);
    if (!fname || rawPath !== '/' + fname || !/^[a-zA-Z0-9._-]+$/.test(fname)) {
        return res.status(400).send('Arquivo inválido.');
    }
    const receiptPath = '/uploads/receipts/' + fname;
    db.get('SELECT 1 FROM invoices WHERE receipt_url = ? AND client_id = ? LIMIT 1', [receiptPath, req.session.userId], (e1, row1) => {
        if (!e1 && row1) return next();
        db.get('SELECT 1 FROM store_orders WHERE payment_receipt = ? AND client_id = ? LIMIT 1', [receiptPath, req.session.userId], (e2, row2) => {
            if (!e2 && row2) return next();
            return res.status(403).send('Acesso negado a este comprovante.');
        });
    });
});
app.use('/uploads', express.static(uploadsFolder, {
    setHeaders: (res) => { res.setHeader('X-Content-Type-Options', 'nosniff'); }
}));

// GERADOR PIX
function gerarPixCopiaECola(chavePix, nomeTitular, cidadeTitular, valorFatura, idFatura) {
    function pad(str, length) { return str.toString().padStart(length, '0'); }

    const nome = nomeTitular.substring(0, 25).normalize("NFD").replace(/[^a-zA-Z0-9 ]/g, "").toUpperCase();
    const cidade = cidadeTitular.substring(0, 15).normalize("NFD").replace(/[^a-zA-Z0-9 ]/g, "").toUpperCase();
    const txid = idFatura ? idFatura.toString().substring(0, 25) : "***";

    const payloadFormat = "000201";
    const merchantAccount = `0014br.gov.bcb.pix01${pad(chavePix.length, 2)}${chavePix}`;
    const merchantAccountField = `26${pad(merchantAccount.length, 2)}${merchantAccount}`;
    const merchantCategory = "52040000";
    const transactionCurrency = "5303986";

    const valorStr = parseFloat(valorFatura).toFixed(2);
    const transactionAmount = `54${pad(valorStr.length, 2)}${valorStr}`;

    const countryCode = "5802BR";
    const merchantNameField = `59${pad(nome.length, 2)}${nome}`;
    const merchantCityField = `60${pad(cidade.length, 2)}${cidade}`;

    const additionalData = `05${pad(txid.length, 2)}${txid}`;
    const additionalDataField = `62${pad(additionalData.length, 2)}${additionalData}`;

    let payload = `${payloadFormat}${merchantAccountField}${merchantCategory}${transactionCurrency}${transactionAmount}${countryCode}${merchantNameField}${merchantCityField}${additionalDataField}6304`;

    let crc = 0xFFFF;
    for (let c = 0; c < payload.length; c++) {
        crc ^= payload.charCodeAt(c) << 8;
        for (let i = 0; i < 8; i++) {
            if (crc & 0x8000) crc = (crc << 1) ^ 0x1021;
            else crc = crc << 1;
        }
    }
    let hex = (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');

    return payload + hex;
}

// MULTER
// ==========================================
// 📁 CONTROLE RÍGIDO DE UPLOADS (MULTER)
// ==========================================
const ALLOWED_UPLOAD_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf', '.csv', '.xlsx', '.xls', '.doc', '.docx', '.txt']);
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsFolder),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
        const safeExt = ALLOWED_UPLOAD_EXTS.has(ext) ? ext : '';
        cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + safeExt);
    }
});

// Limite para imagens/documentos: 5MB (bloqueia HTML/SVG/JS/executáveis)
const upload = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
            return cb(new Error('Tipo de arquivo não permitido. Envie imagem, PDF ou planilha.'));
        }
        cb(null, true);
    }
});

const videoStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, videosFolder),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
        const base = path.basename(file.originalname || 'video', path.extname(file.originalname || '')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'video';
        cb(null, Date.now() + '-' + base + ext);
    }
});

// Limite para vídeos: 80MB (antes da compressão automática FFmpeg)
const uploadVideo = multer({
    storage: videoStorage,
    limits: { fileSize: 80 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const mime = String(file.mimetype || '').toLowerCase();
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        const allowedExts = ['.mp4', '.mov', '.webm', '.m4v', '.3gp', '.mkv', '.avi'];
        if (mime.startsWith('video/') || mime === 'application/octet-stream' || allowedExts.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Formato inválido. Envie um arquivo de vídeo (.mp4, .mov ou .webm).'), false);
        }
    }
});

// Rate limit exclusivo para uploads pesados (Evita ataque DDoS enchendo seu HD)
const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    max: 15, // Máximo de 15 vídeos por hora por IP
    message: { success: false, msg: "🚫 Limite de uploads excedido. Tente mais tarde." }
});

const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465, // Mudado para 465
    secure: true, // Mudado para true
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS // Use a Senha de App de 16 caracteres gerada no Google
    }
});

if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
    transporter.verify((errSmtp) => {
        if (errSmtp) {
            console.error('❌ [GMAIL SMTP] Falha na autenticação do Gmail:', errSmtp.message);
        } else {
            console.log(`📧 [GMAIL SMTP] Conectado e pronto para enviar e-mails (${process.env.EMAIL_USER})`);
        }
    });
}

async function sendEmailHtml(to, subject, title, message) {
    if (!to || to.includes('undefined')) return;
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) return;

    const senderEmail = process.env.EMAIL_USER;
    const htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #ddd; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #000; padding: 20px; text-align: center;">
            <h1 style="color: #d4af37; margin: 0;">MANÉ CARGO</h1>
            <p style="color: #fff; font-size: 10px; margin: 0;">LOGÍSTICA INTERNACIONAL</p>
        </div>
        <div style="padding: 30px; background-color: #fff; color: #333;">
            <h2 style="color: #0b4da2; border-bottom: 2px solid #d4af37; padding-bottom: 10px;">${title}</h2>
            <p style="font-size: 16px; line-height: 1.6;">${message}</p>
            <br>
            <a href="${process.env.BASE_URL || 'https://manecargo.com'}" style="background-color: #28a745; color: #fff; padding: 10px 20px; text-decoration: none; border-radius: 5px; font-weight: bold;">Acessar Minha Conta</a>
        </div>
        <div style="background-color: #f4f4f4; padding: 15px; text-align: center; font-size: 12px; color: #777;">
            <p>Mané Cargo Ltda</p>
            <p>Não responda a este e-mail automático.</p>
        </div>
    </div>
    `;

    try {
        await transporter.sendMail({
            from: `"Mané Cargo Logística" <${senderEmail}>`,
            to: to,
            subject: subject,
            html: htmlContent
        });
        console.log(`📧 Email enviado para ${to}`);
    } catch (error) {
        console.error("❌ Erro ao enviar email:", error);
    }
}

// BACKUP AUTOMÁTICO DIÁRIO (CORRIGIDO PARA O DISCO PERMANENTE)
cron.schedule('0 3 * * *', async () => {
    // Desativado: backup consistente (WAL) já roda via cron do Ubuntu (/usr/local/bin/backup-manecargo.sh)
    return;
    console.log('⏳ Iniciando backup automático do banco de dados...');
    const adminEmail = process.env.BACKUP_EMAIL || process.env.EMAIL_USER || '';

    if (!fs.existsSync(dbPath)) {
        console.error('❌ Arquivo de banco de dados não encontrado em:', dbPath);
        return;
    }

    const dataAtual = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');

    const mailOptions = {
        from: `"Mané Cargo - Cofre" <${process.env.EMAIL_USER}>`,
        to: adminEmail,
        subject: `📦 [BACKUP] Mané Cargo - ${dataAtual}`,
        html: `
            <div style="font-family: Arial, sans-serif; border: 1px solid #ddd; padding: 20px;">
                <h2 style="color: #28a745;">✅ Cópia de Segurança Pronta</h2>
                <p>Segue o backup diário automático do sistema <b>Mané Cargo</b>.</p>
                <p>Data: <b>${dataAtual}</b> às 03:00</p>
            </div>
        `,
        attachments: [{ filename: `backup_manecargo_${dataAtual}.db`, path: dbPath }]
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`✅ Backup enviado com sucesso para ${adminEmail}`);
    } catch (error) {
        console.error("❌ Erro no backup:", error);
    }
});

// IA GEMINI UTILITÁRIOS
function fileToGenerativePart(filePath, mimeType) {
    return {
        inlineData: {
            data: Buffer.from(fs.readFileSync(filePath)).toString("base64"),
            mimeType
        },
    };
}

function logSystemAction(req, action, details) {
    const userLogado = req.session ? req.session.user : null;
    const user = userLogado ? `${userLogado.name} (${userLogado.email})` : 'Sistema/Desconhecido';
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'Desconhecido';

    db.run("INSERT INTO system_logs (user_name, action, details, ip_address) VALUES (?, ?, ?, ?)",
        [user, action, details, ip],
        (err) => { if(err) console.error("Erro ao salvar log no sistema:", err); }
    );
}

const client = new MercadoPagoConfig({ accessToken: process.env.MP_ACCESS_TOKEN });
const payment = new Payment(client);

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
// static ja configurado no topo

// SESSÕES (CONFIGURAÇÃO PARA RENDER)
app.set('trust proxy', 1);

app.use(session({
    store: new SQLiteStore({
        db: 'sessions.db',
        dir: discoPermanente
    }),
    secret: ((process.env.SESSION_SECRET || '').trim() || (process.env.NODE_ENV === 'production' ? (() => { throw new Error('SESSION_SECRET obrigatorio em producao'); })() : require('crypto').randomBytes(32).toString('hex'))),
    resave: false,
    saveUninitialized: false,
    name: 'manecargo_sessid', // Nome genérico para esconder que é Express
    cookie: {
        httpOnly: true, // Impede que scripts maliciosos (XSS) leiam o cookie de sessão
        secure: 'auto', // Requer HTTPS no Render
        sameSite: 'lax', // Proteção contra ataques CSRF
        maxAge: 7 * 24 * 60 * 60 * 1000 // Expira em 7 dias
    }
}));

// MIDDLEWARES DE AUTENTICAÇÃO
const adminOnly = (req, res, next) => {
    if (req.session.userId && req.session.role === 'admin') return next();
    res.redirect('/?error=acesso_negado');
};

const employeeOnly = (req, res, next) => {
    if (req.session.userId && (req.session.role === 'employee' || req.session.role === 'admin')) return next();
    res.redirect('/?error=acesso_negado');
};

const loggedIn = (req, res, next) => {
    if (req.session.userId) return next();
    res.redirect('/');
};

app.get('/dashboard-admin.html', adminOnly, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard-admin.html'));
});

app.get('/dashboard-employee.html', employeeOnly, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard-employee.html'));
});

app.get('/dashboard-client.html', loggedIn, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard-client.html'));
});
app.get('/dashboard-vip.html', loggedIn, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard-vip.html'));
});

app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '1h',
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    }
}));

const requireAuthApi = (req, res, next) => {
    if (req.session && req.session.userId) return next();
    return res.status(401).json({ success: false, msg: 'Sessão expirada. Faça login novamente.' });
};

const requireStaffApi = (req, res, next) => {
    if (req.session && req.session.userId && ['admin', 'employee'].includes(req.session.role)) return next();
    return res.status(403).json({ success: false, msg: 'Acesso restrito à equipe Mané Cargo.' });
};

const requireAdminApi = (req, res, next) => {
    if (req.session && req.session.userId && req.session.role === 'admin') return next();
    return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
};

// Rotas administrativas e operacionais blindadas por RBAC
app.use([
    '/api/export/smart-excel',
    '/api/schedule/create-availability',
    '/api/schedule/delete-availability',
    '/api/orders/create',
    '/api/manifest',
    '/api/boxes/create',
    '/api/boxes/delete',
    '/api/update-volumes',
    '/api/update-package',
    '/api/clients/toggle',
    '/api/videos/upload',
    '/api/videos/delete',
    '/api/invoices/list',
    '/api/invoices/create',
    '/api/invoices/delete',
    '/api/invoices/bulk-delete',
    '/api/dashboard-stats',
    '/api/shipments/list',
    '/api/shipments/pending-boxes',
    '/api/shipments/manifest',
    '/api/orders/mark-printed',
    '/api/clients',
    '/api/schedule/status',
    '/api/schedule/lotes',
    '/api/invoices/check_amount',
    '/api/videos/delete-bulk'
], requireStaffApi);

app.use(/^\/api\/invoices$/, requireStaffApi);
app.use(/^\/api\/invoices\/[^/]+\/(force-pay|approve-receipt|link-shared-receipt)$/, requireStaffApi);
app.use([
    '/api/consertar-banco',
    '/api/admin/zap-qr',
    '/api/admin/broadcast-zap',
    '/api/admin-reset-password',
    '/api/admin/force-backup',
    '/api/admin/store/orders/status',
    '/api/add-lote',
    '/api/add-lote-box'
], requireAdminApi);
app.use(/^\/api\/orders\/[^/]+\/(deliver|undo-delivery)$/, requireStaffApi);

// Rotas de cliente autenticadas + proteção Anti-IDOR (filtram por req.session.userId)
app.use([
    '/api/orders',
    '/api/boxes',
    '/api/history',
    '/api/full-receipt',
    '/api/print-receipt',
    '/api/receipt-data',
    '/api/invoices/my_invoices',
    '/api/invoices/check-status',
    '/receber-comprovante',
    '/api/gerar-pix',
    '/api/schedule/availability'
], requireAuthApi);

app.use('/api/orders/by-client/:clientId', requireAuthApi, (req, res, next) => {
    if (!['admin', 'employee'].includes(req.session.role) && String(req.params.clientId) !== String(req.session.userId)) {
        return res.status(403).json({ success: false, msg: 'Acesso negado aos pedidos de outro cliente.' });
    }
    next();
});

// ==========================================
// ROTA: EXPORTAR EXCEL INTELIGENTE (PESO 100% SINCRONIZADO COM O DASHBOARD)
// ==========================================
app.get('/api/export/smart-excel', (req, res) => {

    // 1. MÁGICA DA SINCRONIZAÇÃO: Pega o peso EXATO igualzinho à Visão Geral
    const sqlWeight = `SELECT SUM(weight) as totalWeight FROM orders WHERE deleted = 0 OR deleted IS NULL`;

    // 2. Pega os boxes para listar as mercadorias e contar as caixas físicas
    const sqlBoxes = `SELECT * FROM boxes WHERE deleted = 0 OR deleted IS NULL`;

    db.get(sqlWeight, [], (err, stats) => {
        if (err) return res.status(500).send("Erro ao buscar peso das encomendas.");

        // Peso Líquido cravado com o Dashboard
        let totalNetWeight = parseFloat((stats && stats.totalWeight) || 0);

        db.all(sqlBoxes, [], async (err, rows) => {
            if (err) return res.status(500).send("Erro ao buscar boxes.");

            try {
                let itemMap = {};
                let uniqueBoxes = new Set(); // Conta os caixotes (BOX 1, BOX 2)

                // SOMAR ITENS E SEPARAR AS CAIXAS FÍSICAS
                rows.forEach(row => {
                    // Guarda o nome do Box (ex: "BOX 1"). Ignora os repetidos!
                    if (row.box_code) {
                        uniqueBoxes.add(row.box_code.trim().toUpperCase());
                    }

                    // Organiza os produtos (inalterado)
                    if (row.products) {
                        let items = row.products.split(/,|\n/);
                        items.forEach(item => {
                            let cleanItem = item.trim();
                            if (!cleanItem) return;

                            let match = cleanItem.match(/^(\d+)\s*(.*)$/) || cleanItem.match(/^(.*)\s+(\d+)$/);
                            let qtd = 1, nome = cleanItem;

                            if (match) {
                                if (!isNaN(match[1])) { qtd = parseInt(match[1]); nome = match[2]; }
                                else { qtd = parseInt(match[2]); nome = match[1]; }
                            }

                            nome = nome.trim() || "ITENS DIVERSOS";
                            itemMap[nome] = (itemMap[nome] || 0) + qtd;
                        });
                    }
                });

                // ==========================================
                // CÁLCULO DE PESOS BRUTOS E CAIXAS
                // ==========================================
                const totalVolumes = uniqueBoxes.size; // Ex: 2 (BOX 1 e BOX 2)
                const pesoPorCaixaVazia = 4; // Cada caixote pesa 4 kilos
                const pesoTotalDasCaixasDePapelao = totalVolumes * pesoPorCaixaVazia;
                const totalGrossWeight = totalNetWeight + pesoTotalDasCaixasDePapelao; // Roupas + Caixotes

                // ==========================================
                // CRIAR O EXCEL
                // ==========================================
                const workbook = new ExcelJS.Workbook();
                const sheet = workbook.addWorksheet('Nota de venda');

                sheet.columns = [
                    { key: 'item', width: 6 }, { key: 'produto', width: 35 },
                    { key: 'qtd', width: 15 }, { key: 'peso', width: 20 },
                    { key: 'compra', width: 20 }, { key: 'finalidade', width: 15 },
                    { key: 'preco_saida', width: 25 }, { key: 'total_saida', width: 25 }
                ];

                let mesAno = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                mesAno = mesAno.charAt(0).toUpperCase() + mesAno.slice(1);

                // Cabeçalho Principal
                sheet.mergeCells('A1:H1');
                sheet.getCell('A1').value = `EXPORTAÇÃO\nMané Cargo LTDA\n${mesAno}`;
                sheet.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
                sheet.getCell('A1').font = { bold: true };
                sheet.getRow(1).height = 60;

                sheet.addRow([]);
                sheet.addRow(['NOME CLIENTE']);
                sheet.getCell(`A3`).font = { bold: true };
                sheet.addRow([]);
                sheet.getCell(`G4`).value = '<<< Preencher';
                sheet.getCell(`G4`).font = { color: { argb: 'FFFF0000' } };

                sheet.addRow(['ENDEREÇO COMPLETO CLIENTE']);
                sheet.getCell(`A5`).font = { bold: true };
                sheet.addRow([]);
                sheet.getCell(`G6`).value = '<<< Preencher';
                sheet.getCell(`G6`).font = { color: { argb: 'FFFF0000' } };
                sheet.addRow([]);

                // Títulos das Colunas
                const headerRow = sheet.addRow(['ITEM', 'PRODUTO', 'QUANTIDADE', 'PESO LÍQUIDO (KG)', 'PREÇO DE COMPRA', 'FINALIDADE', 'PREÇO UNITÁRIO SAÍDA', 'TOTAL ITEM SAÍDA']);
                headerRow.font = { bold: true };
                headerRow.eachCell(cell => {
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
                    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
                    cell.border = { top: {style:'thin'}, left: {style:'thin'}, bottom: {style:'thin'}, right: {style:'thin'} };
                });

                let keys = Object.keys(itemMap).sort();
                let startRow = 9;

                keys.forEach((nome, index) => {
                    let rowNum = startRow + index;
                    let row = sheet.addRow([
                        index + 1, nome, itemMap[nome], '', '', 'Revenda'
                    ]);

                    // Fórmulas Automáticas do Excel (Preço de Saída x4)
                    sheet.getCell(`G${rowNum}`).value = { formula: `E${rowNum}*4` };
                    sheet.getCell(`G${rowNum}`).numFmt = '"R$ "#,##0.00';
                    sheet.getCell(`H${rowNum}`).value = { formula: `C${rowNum}*G${rowNum}` };
                    sheet.getCell(`H${rowNum}`).numFmt = '"R$ "#,##0.00';
                    sheet.getCell(`H${rowNum}`).font = { bold: true };

                    sheet.getCell(`F${rowNum}`).dataValidation = {
                        type: 'list', allowBlank: true, formulae: ['"Revenda,Amostra"']
                    };

                    row.eachCell(cell => { cell.border = { top: {style:'thin'}, left: {style:'thin'}, bottom: {style:'thin'}, right: {style:'thin'} }; });
                });

                // ==========================================
                // ✨ RODAPÉ INTELIGENTE ✨
                // ==========================================
                let nextRow = sheet.rowCount + 2;

                sheet.mergeCells(`A${nextRow}:H${nextRow}`);
                sheet.getCell(`A${nextRow}`).value = 'RESUMO GERAL DO EMBARQUE';
                sheet.getCell(`A${nextRow}`).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
                sheet.getCell(`A${nextRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1931' } };
                sheet.getCell(`A${nextRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
                sheet.getRow(nextRow).height = 25;

                // 1. Quantidade de Caixotes Físicos (Boxes únicos)
                sheet.mergeCells(`A${nextRow+1}:G${nextRow+1}`);
                sheet.getCell(`A${nextRow+1}`).value = 'QUANTIDADE TOTAL DE CAIXAS (VOLUMES FÍSICOS):';
                sheet.getCell(`A${nextRow+1}`).alignment = { horizontal: 'right', vertical: 'middle' };
                sheet.getCell(`A${nextRow+1}`).font = { bold: true };
                sheet.getCell(`H${nextRow+1}`).value = totalVolumes;
                sheet.getCell(`H${nextRow+1}`).alignment = { horizontal: 'center', vertical: 'middle' };
                sheet.getCell(`H${nextRow+1}`).font = { bold: true, size: 12 };

                // 2. Peso de Cada Caixa
                sheet.mergeCells(`A${nextRow+2}:G${nextRow+2}`);
                sheet.getCell(`A${nextRow+2}`).value = 'PESO DE CADA CAIXA VAZIA (KG):';
                sheet.getCell(`A${nextRow+2}`).alignment = { horizontal: 'right', vertical: 'middle' };
                sheet.getCell(`A${nextRow+2}`).font = { bold: true };
                sheet.getCell(`H${nextRow+2}`).value = pesoPorCaixaVazia;
                sheet.getCell(`H${nextRow+2}`).alignment = { horizontal: 'center', vertical: 'middle' };

                // 3. Peso Líquido (Apenas Encomendas - IDÊNTICO AO DASHBOARD)
                sheet.mergeCells(`A${nextRow+3}:G${nextRow+3}`);
                sheet.getCell(`A${nextRow+3}`).value = 'PESO LÍQUIDO TOTAL DAS ENCOMENDAS (KG):';
                sheet.getCell(`A${nextRow+3}`).alignment = { horizontal: 'right', vertical: 'middle' };
                sheet.getCell(`A${nextRow+3}`).font = { bold: true };
                sheet.getCell(`H${nextRow+3}`).value = totalNetWeight.toFixed(2);
                sheet.getCell(`H${nextRow+3}`).alignment = { horizontal: 'center', vertical: 'middle' };

                // 4. Peso Bruto Total
                sheet.mergeCells(`A${nextRow+4}:G${nextRow+4}`);
                sheet.getCell(`A${nextRow+4}`).value = 'PESO BRUTO TOTAL (CAIXAS + ENCOMENDAS) (KG):';
                sheet.getCell(`A${nextRow+4}`).alignment = { horizontal: 'right', vertical: 'middle' };
                sheet.getCell(`A${nextRow+4}`).font = { bold: true, color: { argb: 'FFFF0000' } };
                sheet.getCell(`H${nextRow+4}`).value = totalGrossWeight.toFixed(2);
                sheet.getCell(`H${nextRow+4}`).alignment = { horizontal: 'center', vertical: 'middle' };
                sheet.getCell(`H${nextRow+4}`).font = { bold: true, size: 12, color: { argb: 'FFFF0000' } };

                // Coloca as bordas
                for (let i = nextRow; i <= nextRow + 4; i++) {
                    sheet.getRow(i).eachCell(cell => {
                        cell.border = { top: {style:'thin'}, left: {style:'thin'}, bottom: {style:'thin'}, right: {style:'thin'} };
                    });
                }

                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', `attachment; filename=Nota_Venda_Padrao.xlsx`);
                await workbook.xlsx.write(res);
                res.end();

            } catch (e) {
                console.error("❌ ERRO AO CRIAR O ARQUIVO EXCEL:", e);
                res.status(500).send("Erro interno ao gerar a planilha.");
            }
        });
    });
});
// ==================================================================
// FUNÇÃO AUXILIAR: Detectar Dispositivo e Salvar Log
// ==================================================================
function logAccess(req, userInput, status, reason) {
    const userAgent = req.headers['user-agent'] || '';
    const isMobile = /mobile|android|iphone|ipad|phone/i.test(userAgent);
    const device = isMobile ? 'Celular 📱' : 'Computador 💻';
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'IP Oculto';

    const sql = "INSERT INTO access_logs (user_input, status, reason, device, ip_address) VALUES (?, ?, ?, ?, ?)";
    db.run(sql, [userInput, status, reason, device, ip], (err) => {
        if(err) console.error("Erro ao salvar log:", err);
    });
}

// ==================================================================
// ROTA: LOGIN INTELIGENTE (COM RASTREAMENTO, ACENTOS E HOMÔNIMOS)
// ==================================================================
app.post('/api/login', (req, res) => {
    const { login, password, role } = req.body;
    const loginClean = login.trim(); // Remove espaços extras sem querer

    // 1. Busca inicial por Email, Celular ou Nome Exato
    const sql = "SELECT * FROM users WHERE email = ? OR phone = ? OR LOWER(name) = LOWER(?)";

    db.all(sql, [loginClean, loginClean, loginClean], (err, users) => {
        if (err) {
            logAccess(req, loginClean, 'Erro', 'Erro interno no Banco');
            return res.status(500).json({ success: false, msg: 'Erro interno.' });
        }

        // Função interna que finaliza o login testando as senhas
        const validarE_Logar = (listaDeUsuarios) => {
            if (!listaDeUsuarios || listaDeUsuarios.length === 0) {
                logAccess(req, loginClean, 'Falha', 'Usuário não encontrado');
                return res.status(400).json({
                    success: false,
                    msg: '🙋‍♀️ Oi, Ayla aqui! Ainda não encontrei o seu cadastro. Por favor, clique no botão dourado "CRIAR CONTA" logo abaixo para se cadastrar primeiro!',
                    falaAyla: true // <-- Ayla vai falar isso em voz alta
                });
            }

            let usuarioAprovado = null;

            // 2. O SEGREDO DOS NOMES IGUAIS: Testa a senha de TODOS que tem esse nome!
            for (let user of listaDeUsuarios) {
                if (bcrypt.compareSync(password, user.password)) {
                    usuarioAprovado = user; // A senha bateu! É esse o cliente certo.
                    break;
                }
            }

            // Se testou todo mundo e a senha não bateu com ninguém
            if (!usuarioAprovado) {
                logAccess(req, loginClean, 'Falha', 'Senha Incorreta 🔒');
                return res.status(400).json({ success: false, msg: 'Senha incorreta.' });
            }

            // 3. Verifica se a conta está ativa
            if (usuarioAprovado.active !== 1) {
                logAccess(req, loginClean, 'Falha', 'Conta Desativada');
                return res.status(400).json({ success: false, msg: 'Conta desativada. Fale com o suporte.' });
            }

            // 4. Verifica o Cargo
            if (usuarioAprovado.role !== role) {
                logAccess(req, loginClean, 'Falha', `Cargo Errado (Tentou ${role})`);
                return res.status(400).json({
                    success: false,
                    msg: `Login incorreto! Você é ${usuarioAprovado.role}, mas tentou entrar como ${role}.`
                });
            }

            // 5. Sucesso Absoluto
            req.session.userId = usuarioAprovado.id;
            req.session.role = usuarioAprovado.role;
            req.session.user = usuarioAprovado;

            logAccess(req, loginClean, 'Sucesso', `Login Realizado (${usuarioAprovado.role}) ✅`);
            console.log(`✅ Login Sucesso: ${usuarioAprovado.name}`);
            res.json({ success: true, role: usuarioAprovado.role, name: usuarioAprovado.name });
        };

        // --- TRUQUE DOS ACENTOS ---
        // Se a busca normal não achou nada (cliente digitou sem acento e no banco tá com)
        if (users.length === 0) {
            // Puxa todos do banco rapidinho
            db.all("SELECT id, role, name, email, phone, country, document, active, created_at FROM users LIMIT 2000", [], (errAll, allUsers) => {
                if (errAll) return res.status(500).json({ success: false, msg: 'Erro interno.' });

                // Remove acentos da palavra que o cliente digitou ("João" -> "joao")
                const removerAcentos = (str) => str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                const loginSemAcento = removerAcentos(loginClean);

                // Filtra os usuários ignorando acentos
                const usuariosFiltrados = allUsers.filter(u =>
                    u.name && removerAcentos(u.name) === loginSemAcento
                );

                validarE_Logar(usuariosFiltrados);
            });
        } else {
            // Se já achou de primeira pelo e-mail ou celular, só vai!
            validarE_Logar(users);
        }
    });
});
// ==================================================================
// BIOMETRIA: WEB-AUTHN (IMPRESSÃO DIGITAL E FACE ID) - 100% CORRIGIDO
// ==================================================================
const {
    generateRegistrationOptions, verifyRegistrationResponse,
    generateAuthenticationOptions, verifyAuthenticationResponse
} = require('@simplewebauthn/server');

const rpName = 'Mané Cargo Logística';

// 1. Pedir para Registar a Impressão Digital
app.post('/api/webauthn/register-request', async (req, res) => {
    const origin = req.get('origin') || `https://${req.get('host')}`;
    const rpID = new URL(origin).hostname;

    const userId = req.session.userId;
    if (!userId) return res.status(401).json({ error: 'Precisa estar logado.' });

    db.get("SELECT * FROM users WHERE id = ?", [userId], async (err, user) => {
        if (err || !user) return res.status(400).json({ error: 'Utilizador não encontrado.' });

        const userUint8Array = new Uint8Array(Buffer.from(user.id.toString()));

        try {
            // 🌟 A CORREÇÃO ESTÁ AQUI: Adicionamos o "await" para esperar a criptografia!
            const options = await generateRegistrationOptions({
                rpName,
                rpID,
                userID: userUint8Array,
                userName: user.email,
                attestationType: 'none',
                authenticatorSelection: {
                    authenticatorAttachment: 'platform',
                    residentKey: 'required',
                    userVerification: 'preferred'
                }
            });

            req.session.currentChallenge = options.challenge;
            res.json(options);
        } catch (error) {
            console.error("Erro no request:", error);
            res.status(500).json({ error: 'Erro ao gerar biometria.' });
        }
    });
});

// 2. Guardar a Impressão Digital
app.post('/api/webauthn/register-verify', async (req, res) => {
    const origin = req.get('origin') || `https://${req.get('host')}`;
    const rpID = new URL(origin).hostname;

    const userId = req.session.userId;
    const expectedChallenge = req.session.currentChallenge;

    try {
        const verification = await verifyRegistrationResponse({
            response: req.body,
            expectedChallenge,
            expectedOrigin: origin,
            expectedRPID: rpID
        });

        if (verification.verified) {
            const { credential } = verification.registrationInfo;

            const credIdStr = credential.id;
            const pubKeyStr = Buffer.from(credential.publicKey).toString('base64');
            const counter = credential.counter;

            // 🌟 CORREÇÃO: Agora o servidor escuta a resposta do Banco de Dados!
            db.run("UPDATE users SET webauthn_id = ?, webauthn_public_key = ?, webauthn_counter = ? WHERE id = ?",
                [credIdStr, pubKeyStr, counter, userId],
                function(err) {
                    if (err) {
                        console.error("Erro do SQLite:", err.message);
                        return res.status(500).json({ error: 'Erro interno ao guardar no banco de dados.' });
                    }
                    if (this.changes === 0) {
                        console.error("Erro: Nenhum utilizador atualizado. userId:", userId);
                        return res.status(400).json({ error: 'Sessão perdida. Por favor, faça login novamente e tente ativar.' });
                    }
                    // Se chegou aqui, o banco guardou de verdade!
                    res.json({ success: true, msg: 'Impressão Digital ativada com sucesso!' });
                }
            );
        } else {
            res.status(400).json({ error: 'Falha ao verificar a biometria.' });
        }
    } catch (error) {
        console.error("Erro no verify:", error.message);
        res.status(400).json({ error: error.message });
    }
});

// 3. Iniciar o Login com Impressão Digital
app.post('/api/webauthn/login-request', async (req, res) => {
    const origin = req.get('origin') || `https://${req.get('host')}`;
    const rpID = new URL(origin).hostname;

    const { login } = req.body;
    db.get("SELECT * FROM users WHERE email = ? OR phone = ?", [login, login], async (err, user) => {
        if (!user || !user.webauthn_id) {
            return res.status(400).json({ error: 'Nenhuma impressão digital registada para esta conta.' });
        }

        try {
            const options = await generateAuthenticationOptions({
                rpID,
                allowCredentials: [{
                    // 🌟 VERSÃO NOVA: O 'id' agora usa o texto diretamente, sem precisar de Buffer!
                    id: user.webauthn_id,
                    type: 'public-key'
                }],
                userVerification: 'preferred'
            });

            req.session.currentChallenge = options.challenge;
            req.session.loginAttemptUserId = user.id;
            res.json(options);
        } catch (error) {
            console.error("Erro no login request:", error);
            res.status(500).json({ error: 'Erro ao gerar pedido de login.' });
        }
    });
});


// ==================================================================
// 4. Rota: Validar a Impressão Digital no Login (VERSÃO ÚNICA E BLINDADA)
// ==================================================================
app.post('/api/webauthn/login-verify', (req, res) => {
    console.log("🔥 CHEGOU NA ROTA BLINDADA DO LOGIN!");

    // Suporta tanto o nome da sessão antigo como o novo
    const userId = req.session.loginUserId || req.session.loginAttemptUserId;
    const expectedChallenge = req.session.currentChallenge;

    if (!userId || !expectedChallenge) {
        return res.status(400).json({ error: 'Sessão expirada. Tente de novo.' });
    }

    db.get("SELECT * FROM users WHERE id = ?", [userId], async (err, user) => {
        if (err || !user) return res.status(400).json({ error: 'Erro ao recuperar conta.' });

        try {
            console.log(`🔥 Lendo credenciais do utilizador: ${user.name}`);
            const publicKeyBytes = new Uint8Array(Buffer.from(user.webauthn_public_key, 'base64'));

            const origin = req.get('origin') || `https://${req.get('host')}`;
            const rpID = new URL(origin).hostname;

            const verification = await verifyAuthenticationResponse({
                response: req.body,
                expectedChallenge,
                expectedOrigin: origin,
                expectedRPID: rpID,

                // 🛡️ MODO BLINDADO: Para versões v9 ou mais antigas
                authenticator: {
                    credentialID: new Uint8Array(Buffer.from(user.webauthn_id, 'base64')),
                    credentialPublicKey: publicKeyBytes,
                    counter: user.webauthn_counter || 0
                },

                // 🛡️ MODO BLINDADO: Para versões v10 ou mais novas
                credential: {
                    id: user.webauthn_id,
                    publicKey: publicKeyBytes,
                    counter: user.webauthn_counter || 0
                }
            });

            console.log("🔥 Biblioteca validou com sucesso? ", verification.verified);

            if (verification.verified) {
                // --- 🛡️ TRAVA DE SEGURANÇA POR CARGO (NOVIDADE) ---
                // Pegamos o role que o utilizador escolheu na tela de login (veio no corpo da requisição ou guardamos antes)
                // Se não enviou o role, vamos assumir que ele deve ser validado.

                // NOTA: Para biometria ser 100% segura, o ideal é passar o 'role' no fetch do login-request
                // Mas aqui vamos garantir que ele só entra se o cargo bater com o que está no Banco.

                const newCounter = verification.authenticationInfo?.newCounter || 0;
                db.run("UPDATE users SET webauthn_counter = ? WHERE id = ?", [newCounter, user.id]);

                // Criamos a sessão
                req.session.userId = user.id;
                req.session.role = user.role;
                req.session.user = user;

                delete req.session.loginUserId;
                delete req.session.loginAttemptUserId;
                delete req.session.currentChallenge;

                // Retornamos o cargo real para o JavaScript saber para onde redirecionar
                res.json({ success: true, role: user.role, name: user.name });

            } else {
                res.status(400).json({ error: 'Falha na verificação da biometria.' });
            }
        } catch (error) {
            console.error("❌ ERRO REAL DENTRO DA BIBLIOTECA:", error.message);
            res.status(400).json({ error: 'Erro de segurança: ' + error.message });
        }
    });
});
// --- ROTA EXTRA: Para o Admin ver os Logs ---
app.get('/api/admin/logs', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    if (req.session.role !== 'admin') {
        return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
    }
    db.all("SELECT id, user_input, status, device, ip_address, reason, created_at FROM access_logs ORDER BY id DESC LIMIT 100", (err, rows) => {
        if (err) return res.status(500).json({ success: false, msg: 'Erro ao consultar logs.' });
        res.json(rows || []);
    });
});
app.post('/api/logout', (req, res) => { req.session.destroy(); res.json({success: true}); });
// ROTA: Checar Sessão Ativa (Para Auto-Login)
app.get('/api/check-session', (req, res) => {
    if (req.session.userId && req.session.user) {
        res.json({
            loggedIn: true,
            user: {
                id: req.session.userId,
                name: req.session.user.name,
                email: req.session.user.email,
                role: req.session.role,
                profile_pic: req.session.user.profile_pic // <-- ADICIONADA ESTA LINHA: Envia a foto do perfil
            }
        });
    } else {
        res.json({ loggedIn: false });
    }
});
app.get('/api/user', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({});
    db.get("SELECT id, role, name, email, phone, country, document, profile_pic, active, express_points, created_at FROM users WHERE id = ?", [req.session.userId], (err, row) => {
        if (err) return res.status(500).json({});
        if (!row) return res.status(404).json({});
        res.json(row);
    });
});
// ROTA: Alterar Senha (CORRIGIDA)
app.post('/api/users/change-password', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Não autorizado. Por favor, faça login novamente.' });
    }

    const currentPass = typeof (req.body && req.body.currentPass) === 'string' ? req.body.currentPass : '';
    const newPass = typeof (req.body && req.body.newPass) === 'string' ? req.body.newPass : '';
    if (!currentPass || !newPass) {
        return res.status(400).json({ success: false, message: 'Preencha a senha atual e a nova senha.' });
    }
    if (newPass.length < 6) {
        return res.status(400).json({ success: false, message: 'A nova senha deve ter pelo menos 6 caracteres.' });
    }
    const userId = req.session.userId;

    // 1. Busca a senha atual do banco
    db.get("SELECT password FROM users WHERE id = ?", [userId], (err, user) => {
        if (err || !user || !user.password) return res.status(500).json({ success: false, message: "Erro ao buscar usuário." });

        // 2. Verifica se a senha atual confere
        if (!bcrypt.compareSync(currentPass, user.password)) {
            return res.status(400).json({ success: false, message: "❌ A senha atual está incorreta." });
        }

        // 3. Criptografa a nova senha e salva
        const newHash = bcrypt.hashSync(newPass, 10);
        db.run("UPDATE users SET password = ? WHERE id = ?", [newHash, userId], (err) => {
            if (err) return res.json({ success: false, message: "Erro ao atualizar." });
            res.json({ success: true, message: "✅ Senha alterada com sucesso!" });
        });
    });
});
// Exemplo de como você deve atualizar a imagem ao carregar os dados do utilizador
async function loadUserProfileData() {
    try {
        const res = await fetch('/api/user');
        const user = await res.json();

        if (user.name) {
            // Atualiza o nome (você já devia ter algo parecido)
            document.getElementById('user-name-display').innerText = user.name;
        }

        // --- CÓDIGO NOVO PARA A FOTO DE PERFIL ---
        if (user.profile_pic) {
            // Se o utilizador tiver foto, construa o caminho correto
            // Verifique se a pasta de uploads se chama mesmo '/uploads/' no seu servidor
            const profilePicUrl = `/uploads/${user.profile_pic}`;

            // Atualiza a foto no Cabeçalho VIP
            const vipImg = document.getElementById('vip-profile-img');
            if (vipImg) vipImg.src = profilePicUrl;

            // Atualiza a foto na aba "Perfil" (que você já tinha)
            const profileImg = document.getElementById('profile-img-display');
            if (profileImg) profileImg.src = profilePicUrl;
        }
        // -----------------------------------------

    } catch (error) {
        console.error("Erro ao carregar os dados do perfil:", error);
    }
}

// ==========================================
// ROTA SECRETA PARA CONSERTAR O BANCO DE DADOS (VERSÃO AVANÇADA)
// ==========================================
app.get('/api/consertar-banco', (req, res) => {
    // 1. Adicionamos a coluna de forma simples, sem o relógio automático (o SQLite aceita isso)
    db.run("ALTER TABLE users ADD COLUMN created_at DATETIME", (err) => {
        // Se der erro aqui, é porque a coluna já foi criada antes, não tem problema.

        // 2. Preenchemos todos os clientes antigos com a data/hora de agora (para não ficarem com o "-")
        db.run("UPDATE users SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL", () => {

            // 3. Criamos o "Gatilho" Mágico!
            // Ele avisa ao banco: "Toda vez que um cliente novo entrar, carimba a data de hoje nele!"
            const triggerSql = `
                CREATE TRIGGER IF NOT EXISTS carimbar_data_novo_cliente
                AFTER INSERT ON users
                FOR EACH ROW
                WHEN NEW.created_at IS NULL
                BEGIN
                    UPDATE users SET created_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
                END;
            `;

            db.run(triggerSql, (errTrigger) => {
                if (errTrigger) {
                    return res.json({ status: "Erro no Gatilho", erro: errTrigger.message });
                }
                res.json({
                    status: "Sucesso Absoluto! 🚀",
                    mensagem: "Coluna corrigida, clientes antigos atualizados e gatilho automático ativado!"
                });
            });
        });
    });
});
// --- ROTA DE CLIENTES (À PROVA DE FALHAS) ---
app.get('/api/clients', (req, res) => {
    // 1. Tenta buscar os clientes organizados pela data nova
    db.all("SELECT id, role, name, email, phone, country, document, profile_pic, active, express_points, created_at FROM users WHERE role = 'client' ORDER BY created_at DESC LIMIT 2000", (err, rows) => {
        if (err) {
            // 2. SE DER ERRO (A coluna ainda não existe), ele não quebra!
            // Ele faz a busca normal e devolve os clientes para a tela não ficar vazia.
            db.all("SELECT id, role, name, email, phone, country, document, profile_pic, active, express_points, created_at FROM users WHERE role = 'client' LIMIT 2000", (err2, rows2) => {
                if(err2) {
                    console.error("Erro extremo ao buscar clientes:", err2);
                    return res.json([]);
                }
                res.json(rows2); // Manda os clientes pra tela
            });
        } else {
            // Se a coluna nova funcionou, manda os clientes já organizados
            res.json(rows);
        }
    });
});
// --- ROTA DE DADOS COMPLETOS PARA O RECIBO ---
app.get('/api/full-receipt/:orderId', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ success: false, msg: 'Encomenda inválida.' });
    }

    const sqlOrder = `
        SELECT orders.*, users.name as client_name, users.phone, users.document, users.country
        FROM orders
        JOIN users ON orders.client_id = users.id
        WHERE orders.id = ?
    `;
    const sqlBoxes = 'SELECT * FROM boxes WHERE order_id = ?';

    db.get(sqlOrder, [orderId], (err, order) => {
        if (err) {
            console.error('Erro em GET /api/full-receipt/:orderId:', err.message);
            return res.status(500).json({ success: false, msg: 'Erro ao buscar encomenda.' });
        }
        if (!order) return res.status(404).json({ success: false, msg: "Encomenda não encontrada." });
        if (!['admin', 'employee'].includes(req.session.role) && String(order.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ success: false, msg: 'Acesso negado a este recibo.' });
        }

        db.all(sqlBoxes, [orderId], (errBoxes, boxes) => {
            if (errBoxes) return res.status(500).json({ success: false, msg: 'Erro nas caixas.' });
            res.json({ success: true, order: order, boxes: boxes || [] });
        });
    });
});
// --- ROTA DE CADASTRO (COM VALIDAÇÃO DE SEGURANÇA CORRIGIDA) ---
app.post('/api/register', (req, res) => {
    const {name, email, phone, country, document, password} = req.body;

    // 1. Validação de Campos Vazios
    if (!name || !email || !password || !phone || !document || !country) {
        return res.json({success: false, msg: 'Preencha todos os campos obrigatórios.'});
    }

    // 2. Validação de Senha (Mínimo 6 caracteres)
    if (password.length < 6) {
        return res.json({success: false, msg: 'A senha deve ter no mínimo 6 caracteres.'});
    }

    // 3. Validação e Limpeza do Documento (A Mágica para Estrangeiros)
    let finalDoc = document.trim(); // Pega o documento do jeito que a pessoa digitou

    // SE FOR BRASIL: Aplica a regra rigorosa (apenas números e valida tamanho 11 ou 14)
    if (country === 'BR') {
        finalDoc = document.replace(/\D/g, ''); // Tira pontos e traços
        if (finalDoc.length !== 11 && finalDoc.length !== 14) {
            return res.json({success: false, msg: 'Documento brasileiro inválido. Digite um CPF (11) ou CNPJ (14) válido.'});
        }
    } else {
        // SE FOR OUTRO PAÍS: Deixa passar do jeito que está, apenas verifica se não é muito curto
        if (finalDoc.length < 4) {
            return res.json({success: false, msg: 'Documento internacional muito curto. Verifique o número digitado.'});
        }
    }

    // 4. Validação de Telefone (Apenas tira os caracteres especiais)
    const cleanPhone = phone.replace(/[^\d+]/g, ''); // Mantém apenas números e o sinal de '+' se houver
    if (cleanPhone.length < 8) {
        return res.json({success: false, msg: 'Telefone inválido. Verifique o número digitado.'});
    }

    // 5. Validação de Email (Formato básico)
    if (!email.includes('@') || !email.includes('.')) {
        return res.json({success: false, msg: 'E-mail inválido.'});
    }

    // 6. Se passou por tudo, criptografa e salva
    const bcrypt = require('bcrypt');
    // 6. Se passou por tudo, criptografa e salva
    const hash = bcrypt.hashSync(password, 10);

    // Salva no banco (usando finalDoc para respeitar a regra do país)
    db.run(`INSERT INTO users (role, name, email, phone, country, document, password) VALUES ('client', ?, ?, ?, ?, ?, ?)`,
        [name, email, cleanPhone, country, finalDoc, hash], (err) => {
            if (err) {
                console.error(err);
                return res.json({success: false, msg: 'Erro: E-mail ou Documento já cadastrados.'});
            }
            res.json({success: true});
    });
});
// ==========================================
// CONTROLE DE DESPESAS (LUCRO REAL)
// ==========================================

// 1. Adicionar Despesa
app.post('/api/expenses/add', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
    const { description, category, amount, date } = req.body;

    db.run("INSERT INTO expenses (description, category, amount, date) VALUES (?, ?, ?, ?)",
        [description, category, amount, date],
        (err) => res.json({ success: !err })
    );
});

// 2. Listar Despesas
app.get('/api/expenses/list', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    db.all("SELECT * FROM expenses ORDER BY date DESC", (err, rows) => {
        res.json(rows || []);
    });
});

// ==============================================================
// 🌟 PROCESSAMENTO DA FILA DO ZAP (INTEGRADO AO RENDER)
// ==============================================================
let isProcessingZapQueue = false;
const processingZapIds = new Set();

async function processarFilaDoZap() {
    if (isProcessingZapQueue) return;
    isProcessingZapQueue = true;

    const targetUrl = process.env.ZAP_API_URL || process.env.ZAP_MICROSERVICE_URL || (process.env.BASE_URL || 'https://manecargo.com');
    const targetSecret = (process.env.ZAP_SECRET || '').trim();

    db.all("SELECT * FROM zap_queue ORDER BY id ASC LIMIT 10", async (err, rows) => {
        try {
            if (err || !rows || rows.length === 0) {
                isProcessingZapQueue = false;
                return;
            }

        console.log(`📦 [FILA DO ZAP] Encontradas ${rows.length} mensagens. Processando...`);

        for (const msg of rows) {
            if (processingZapIds.has(msg.id)) continue;
            processingZapIds.add(msg.id);
            try {
                // 1. Sanitização do número
                let cleanPhone = msg.numero ? msg.numero.replace(/\D/g, '') : '';
                if (!cleanPhone || cleanPhone.length < 8) {
                    console.log(`⚠️ Mensagem #${msg.id} descartada: número inválido (${msg.numero}).`);
                    db.run("DELETE FROM zap_queue WHERE id = ?", [msg.id]);
                    continue;
                }

                // 2. Mapeamento dos campos para o Microserviço
                const isTexto = (msg.tipo === 'text' || msg.tipo === 'texto');
                let payload = {
                    numero: cleanPhone,
                    tipo: isTexto ? 'texto' : 'documento',
                    texto: isTexto ? msg.conteudo : undefined
                };

                // 3. Tratamento de Anexos/PDFs
                if (!isTexto && msg.conteudo) {
                    try {
                        const conteudoPronto = JSON.parse(msg.conteudo);
                        payload.arquivoBase64 = conteudoPronto.data;
                        payload.fileName = conteudoPronto.filename || 'Documento.pdf';
                        payload.mimetype = conteudoPronto.mimetype || 'application/pdf';
                        payload.legenda = msg.opcoes ? JSON.parse(msg.opcoes).caption : '';
                    } catch (errJson) {
                        console.error(`❌ Mensagem #${msg.id} com anexo corrompido. Removendo da fila.`);
                        db.run("DELETE FROM zap_queue WHERE id = ?", [msg.id]);
                        continue;
                    }
                }

                // 4. Requisição HTTP ao Microserviço no Render
                const response = await fetch(`${targetUrl}/api/enviar`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${targetSecret}`
                    },
                    body: JSON.stringify(payload)
                });

                const rawText = await response.text();
                let resultado = {};
                try {
                    resultado = JSON.parse(rawText);
                } catch(e) {
                    console.error(`⚠️ Microserviço (${targetUrl}) pode estar acordando ou offline.`);
                    break;
                }

                if (response.ok && resultado.success) {
                    console.log(`🚀 [FILA DO ZAP] Mensagem #${msg.id} enviada para ${cleanPhone}!`);
                    db.run("DELETE FROM zap_queue WHERE id = ?", [msg.id]);
                } else {
                    console.error(`❌ Falha no microserviço para msg #${msg.id}:`, resultado.error || resultado);
                    db.run("DELETE FROM zap_queue WHERE id = ?", [msg.id]);
                }

                // Intervalo de segurança de 2 segundos entre envios
                await new Promise(resolve => setTimeout(resolve, 2000));

            } catch (erroEnvio) {
                console.error(`❌ Erro na comunicação com ${targetUrl}:`, erroEnvio.message);
                break;
            } finally {
                processingZapIds.delete(msg.id);
            }
        }
        } finally {
            isProcessingZapQueue = false;
        }
    });
}

// Executa a cada 10 segundos
setInterval(processarFilaDoZap, 10000);
// 🚀 CÓDIGO ESSENCIAL: Ativa a verificação automática da fila a cada 10 segundos
// Substitui a inicialização pesada por um verificador de status simples
async function ligarMotorDoZap(res = null) {
    try {
        const response = await fetch(`${ZAP_API_URL}/api/status`, {
            headers: { 'Authorization': `Bearer ${ZAP_SECRET}` }
        });
        const data = await response.json();

        if (res && !res.headersSent) {
            if (data.qr) return res.json({ success: true, qr: data.qr });
            return res.json({ success: true, msg: data.status });
        }
    } catch (error) {
        if (res && !res.headersSent) res.json({ success: false, msg: "Servidor do Zap está offline." });
    }
}
// =========================================================================
// 🚀 FUNÇÃO PARA ESVAZIAR A SALA DE ESPERA (DISPARAR MENSAGENS ATRASADAS)
// =========================================================================
/*function processarFilaDoZap() {
    console.log("🚦 [FILA DO ZAP] Verificando se há mensagens pendentes...");

    db.all("SELECT * FROM zap_queue ORDER BY id ASC", async (err, rows) => {
        if (err || !rows || rows.length === 0) return;

        console.log(`📦 [FILA DO ZAP] Encontradas ${rows.length} mensagens! Disparando...`);

        for (const msg of rows) {
            if (!sock || !sock.user) {
                console.log("⚠️ [FILA DO ZAP] Zap caiu enquanto esvaziava a fila. Pausando...");
                break;
            }

            try {
                let conteudoPronto = msg.conteudo;
                let opcoesProntas = msg.opcoes ? JSON.parse(msg.opcoes) : {};

                if (msg.tipo !== 'text') {
                    conteudoPronto = JSON.parse(msg.conteudo);
                }

                // 🔥 O RADAR DO 9º DÍGITO NA FILA!
                let jidDestino = msg.numero;
                if (!jidDestino.includes('@g.us')) {
                    const numLimpo = jidDestino.split('@')[0];
                    const [resultado] = await sock.onWhatsApp(numLimpo).catch(()=>[]);
                    if (resultado && resultado.exists) jidDestino = resultado.jid;
                }

                // Dispara para o destino correto
                if (msg.tipo === 'text') {
                    await sock.sendMessage(jidDestino, { text: conteudoPronto });
                } else {
                     const buffer = Buffer.from(conteudoPronto.data, 'base64');
                     const mime = conteudoPronto.mimetype;
                     if (msg.tipo === 'audio') {
                         await sock.sendMessage(jidDestino, { audio: buffer, mimetype: 'audio/mp4', ptt: opcoesProntas.sendAudioAsVoice || false });
                     } else if (msg.tipo === 'video') {
                         await sock.sendMessage(jidDestino, { video: buffer, caption: opcoesProntas.caption || '', mimetype: 'video/mp4' });
                     } else if (msg.tipo === 'image') {
                         await sock.sendMessage(jidDestino, { image: buffer, caption: opcoesProntas.caption || '' });
                     } else {
                         await sock.sendMessage(jidDestino, { document: buffer, mimetype: mime, fileName: conteudoPronto.filename || 'Arquivo.pdf', caption: opcoesProntas.caption || '' });
                     }
                }

                console.log(`🚀 [FILA DO ZAP] Mensagem atrasada enviada para o destino correto!`);
                db.run("DELETE FROM zap_queue WHERE id = ?", [msg.id]);
                await new Promise(resolve => setTimeout(resolve, 3000));

            } catch (erroEnvio) {
                console.error(`❌ [FILA DO ZAP] Falha ao enviar msg ${msg.id}:`, erroEnvio.message);
            }
        }
    });
}*/
// ==============================================================
// 📱 ROTA PARA GERAR QR CODE
// ==============================================================

// ==============================================================
// 🔄 AUTO-START DO MICROSERVIÇO LOCAL DO WHATSAPP (PORTA 3001)
// ==============================================================
(function ensureLocalZapService() {
    if (!/^http:\/\/(127\.0\.0\.1|localhost):3001/.test(ZAP_API_URL)) return;
    const { spawn } = require('child_process');
    const zapScript = path.join(__dirname, 'motor-zap', 'server.js');
    if (!fs.existsSync(zapScript)) return;

    fetch(`${ZAP_API_URL}/api/status`, { headers: { 'Authorization': `Bearer ${ZAP_SECRET}` } })
        .catch(() => {
            console.log('🔌 [MOTOR ZAP] Iniciando serviço persistente do WhatsApp na porta 3001...');
            const child = spawn(process.execPath, [zapScript], {
                cwd: __dirname,
                stdio: 'inherit',
                windowsHide: true
            });
            child.on('exit', (code) => {
                console.warn(`⚠️ [MOTOR ZAP] Processo encerrado (código ${code}). Reiniciando em 3s...`);
                setTimeout(ensureLocalZapService, 3000);
            });
        });
})();

app.get('/api/admin/zap-qr', async (req, res) => {
    try {
        const response = await fetch(`${ZAP_API_URL}/api/status`, {
            headers: { 'Authorization': `Bearer ${ZAP_SECRET}` }
        });
        const statusZap = await response.json();
        res.json(statusZap);
    } catch (e) {
        res.status(500).json({ status: 'erro', message: 'Não foi possível conectar ao microserviço do WhatsApp.' });
    }
});




// ==============================================================
// 📢 ROTA DE ENVIO EM MASSA (ATUALIZADA PARA API EXTERNA)
// ==============================================================
app.post('/api/admin/broadcast-zap', (req, res) => {
    const subject = String((req.body && req.body.subject) || '').trim();
    const message = String((req.body && req.body.message) || '').trim();
    const sendZap = Boolean(req.body && req.body.sendZap);

    if (!subject || !message) {
        return res.status(400).json({ success: false, msg: 'Assunto e mensagem são obrigatórios.' });
    }

    const escMail = (v) => String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    db.all("SELECT email, name, phone FROM users WHERE role = 'client'", [], async (err, clients) => {
        if (err) {
            console.error('Erro ao buscar clientes para broadcast:', err);
            return res.status(500).json({ success: false, msg: 'Erro no banco.' });
        }

        const list = Array.isArray(clients) ? clients : [];
        res.json({ success: true, msg: 'Iniciando envio para ' + list.length + ' clientes...' });

        const safeSubject = escMail(subject);
        const safeMessageHtml = escMail(message).replace(/\r?\n/g, '<br>');

        for (const client of list) {
            if (!client) continue;
            if (client.email) {
                try {
                    const safeName = escMail(client.name || 'Cliente');
                    const mailRes = sendEmailHtml(client.email, '📢 ' + subject, safeSubject, 'Olá ' + safeName + ',<br><br>' + safeMessageHtml);
                    if (mailRes && typeof mailRes.catch === 'function') {
                        mailRes.catch(e => console.error('x Erro email broadcast:', e.message));
                    }
                } catch (e) {
                    console.error('x Erro email broadcast:', e.message);
                }
            }

            if (sendZap && client.phone) {
                const num = String(client.phone).replace(/\D/g, '');
                if (!num) continue;
                const textoZap = '*' + subject + '*\n\nOlá ' + (client.name || 'Cliente') + ',\n' + message;

                try {
                    const zapRes = await fetch(ZAP_API_URL + '/api/enviar', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': 'Bearer ' + ZAP_SECRET
                        },
                        body: JSON.stringify({ numero: num, tipo: 'texto', texto: textoZap })
                    });
                    if (!zapRes.ok) {
                        console.warn('! Zap Global HTTP ' + zapRes.status + ' para ' + num);
                    } else {
                        console.log('✓ Zap Global enviado para: ' + num);
                    }
                    await new Promise(resolve => setTimeout(resolve, 3000));
                } catch (e) {
                    console.error('x Erro no número ' + num + ':', e.message);
                }
            }
        }
    });
});
app.post('/api/expenses/delete', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    const id = req.body.id;

    // Primeiro buscamos o dado para saber o que está sendo apagado (para o log ficar rico)
    db.get("SELECT description, amount FROM expenses WHERE id = ?", [id], (err, row) => {
        if(row) {
            db.run("DELETE FROM expenses WHERE id = ?", [id], (err) => {
                if(!err) {
                    // GRAVA O LOG AQUI
                    logSystemAction(req, 'EXCLUSÃO FINANCEIRA', `Apagou despesa: ${row.description} (R$ ${row.amount})`);
                }
                res.json({ success: !err });
            });
        } else {
            res.json({ success: false });
        }
    });
});

// 4. Relatório Financeiro (Lucro Líquido)
app.get('/api/financial-report', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    const sqlRevenue = "SELECT SUM(amount) as total FROM boxes"; // Ganhos (Boxes)
    const sqlExpenses = "SELECT SUM(amount) as total FROM expenses"; // Gastos

    db.get(sqlRevenue, [], (err, rev) => {
        const revenue = rev ? rev.total : 0;

        db.get(sqlExpenses, [], (err, exp) => {
            const expenses = exp ? exp.total : 0;
            const profit = revenue - expenses;

            res.json({
                revenue: revenue || 0,
                expenses: expenses || 0,
                profit: profit || 0
            });
        });
    });
});
// ==========================================
// ROTA NOVA: BUSCAR LOTES EXISTENTES PARA O ADMIN SELECIONAR
// ==========================================
app.get('/api/schedule/lotes', (req, res) => {
    // Puxa os lotes únicos baseados nas faturas criadas
    const sql = `SELECT DISTINCT COALESCE(b.lote, o.lote, 'Sem Lote') as lote
                 FROM invoices i
                 LEFT JOIN boxes b ON i.box_id = b.id
                 LEFT JOIN orders o ON b.order_id = o.id
                 WHERE COALESCE(b.lote, o.lote) IS NOT NULL`;
    db.all(sql, [], (err, rows) => res.json(rows || []));
});

// ==========================================
// 1. Admin cria janela de datas e NOTIFICA APENAS CLIENTES DO LOTE SELECIONADO
// ==========================================
app.post('/api/schedule/create-availability', async (req, res) => {
    const { start_date, end_date, start_time, end_time, max_slots, lote } = req.body;

    if (!start_date || !end_date) return res.json({ success: false, msg: "Datas inválidas." });

    // 🚀 MÁGICA DO INTERVALO: Cria uma lista com todos os dias entre o início e o fim
    let datasParaInserir = [];
    let dataAtual = new Date(start_date + "T12:00:00"); // T12:00:00 evita bugs de fuso horário
    let dataFinal = new Date(end_date + "T12:00:00");

    while (dataAtual <= dataFinal) {
        let ano = dataAtual.getFullYear();
        let mes = String(dataAtual.getMonth() + 1).padStart(2, '0');
        let dia = String(dataAtual.getDate()).padStart(2, '0');
        datasParaInserir.push(`${ano}-${mes}-${dia}`); // Guarda "2024-05-19", "2024-05-20", etc.
        dataAtual.setDate(dataAtual.getDate() + 1); // Pula pro próximo dia
    }

    let insertsConcluidos = 0;
    let teveErro = false;

    // Salva as vagas de cada dia no banco de dados
    for (let dataStr of datasParaInserir) {
        db.run("INSERT INTO availability (date, start_time, end_time, max_slots, lote) VALUES (?,?,?,?,?)",
            [dataStr, start_time, end_time, max_slots, lote], (err) => {
                if (err) teveErro = true;

                insertsConcluidos++;

                // Quando terminar de salvar o último dia, ele avisa a Ayla para disparar o WhatsApp
                if (insertsConcluidos === datasParaInserir.length) {
                    if (teveErro) return res.json({ success: false, msg: "Erro em alguns dias." });

                    notificarClientesDoLote(lote, start_date, end_date);
                    res.json({ success: true });
                }
            }
        );
    }

   // Função interna que envia o aviso para a fila do WhatsApp e notifica a tela
    function notificarClientesDoLote(lote, inicio, fim) {
        const sql = `SELECT DISTINCT u.phone, u.name, u.id
                     FROM users u
                     JOIN invoices i ON u.id = i.client_id
                     LEFT JOIN boxes b ON i.box_id = b.id
                     LEFT JOIN orders o ON b.order_id = o.id
                     WHERE i.status IN ('approved', 'paid')
                     AND u.phone IS NOT NULL
                     AND COALESCE(b.lote, o.lote, 'Sem Lote') = ?`;

        db.all(sql, [lote], (err2, clientesPagos) => {
            if (err2 || !clientesPagos || clientesPagos.length === 0) return;

            // Formata a data para DD/MM/AAAA
            const formatar = (d) => { const [a, m, di] = d.split('-'); return `${di}/${m}/${a}`; };

            let periodoMsg = inicio === fim
                ? `para o dia *${formatar(inicio)}*`
                : `para o período de *${formatar(inicio)}* até *${formatar(fim)}*`;

            for (let cliente of clientesPagos) {
                try {
                    let cleanPhone = cliente.phone.replace(/\D/g, '');

                    if (!cleanPhone || cleanPhone.length < 8) continue;

                    const zapMsg = `Olá, *${cliente.name}*! 📅\n\nA Mané Cargo acabou de abrir vagas na agenda para o *${lote}* ${periodoMsg}.\n\nComo o seu pagamento já foi confirmado, acesse o seu painel agora mesmo para garantir o seu horário de atendimento!\n\n🔗 ${process.env.BASE_URL || 'https://manecargo.com'}`;

                    // 🚀 ENVIADO PARA A FILA: Garante o envio sequencial sem travar o servidor
                    db.run("INSERT INTO zap_queue (numero, tipo, conteudo) VALUES (?, 'text', ?)", [cleanPhone, zapMsg]);

                    // Notificação web dentro do painel do cliente
                    if (cliente.id && typeof enviarNotificacaoNaTela === 'function') {
                        enviarNotificacaoNaTela(
                            cliente.id,
                            "📅 Agenda Liberada!",
                            `Abrimos vagas para o ${lote} ${periodoMsg}. Corra e agende!`,
                            "/dashboard-client.html"
                        );
                    }
                } catch(e) {
                    console.log(`⚠️ Erro ao colocar aviso de agenda na fila para ${cliente.name}:`, e.message);
                }
            }

            console.log(`🚀 [AGENDA] ${clientesPagos.length} avisos de agenda inseridos na fila do Zap para o ${lote}!`);
        });
    }
});
// Rota que faltava: Lista as janelas criadas (para o Admin ver e excluir)
app.get('/api/schedule/availability', (req, res) => {
    db.all("SELECT * FROM availability WHERE date >= date('now') ORDER BY date ASC, start_time ASC", [], (err, rows) => {
        if(err) return res.json([]);
        res.json(rows);
    });
});
// 2. Admin exclui disponibilidade
app.post('/api/schedule/delete-availability', (req, res) => {
    db.serialize(() => {
        db.run("DELETE FROM appointments WHERE availability_id = ?", [req.body.id]);
        db.run("DELETE FROM availability WHERE id = ?", [req.body.id], (err) => res.json({ success: !err }));
     
    });
});


app.get('/favicon.ico', (req, res) => res.status(204)); // Responde "Sem conteúdo" e para de reclamar
// ==================================================================
// ROTA: BUSCAR VAGAS DE 15 MINUTOS (CORRIGIDA)
// ==================================================================
app.get('/api/schedule/slots-15min', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ status: 'erro', data: [], msg: 'Faça login para continuar.' });
    }
    const userId = req.session.userId;
    const userRole = req.session.role;

    db.all("SELECT * FROM availability WHERE date >= date('now') ORDER BY date ASC, start_time ASC", [], (err, ranges) => {
        if(err || !ranges || ranges.length === 0) return res.json({ status: "ok", data: [] });

        if (!['admin', 'employee'].includes(userRole)) {
            const sqlLotesPagos = `SELECT DISTINCT COALESCE(b.lote, o.lote, 'Sem Lote') as lote
                                   FROM invoices i
                                   LEFT JOIN boxes b ON i.box_id = b.id
                                   LEFT JOIN orders o ON b.order_id = o.id
                                   WHERE i.client_id = ? AND i.status IN ('approved', 'paid')`;

            db.all(sqlLotesPagos, [userId], (errLotes, lotesPagosRows) => {
                if (errLotes || !lotesPagosRows || lotesPagosRows.length === 0) {
                    return res.json({ status: "bloqueado", data: [] });
                }
                const lotesPagos = lotesPagosRows.map(r => r.lote);
                const rangesPermitidos = ranges.filter(r => lotesPagos.includes(r.lote));
                if(rangesPermitidos.length === 0) return res.json({ status: "bloqueado", data: [] });

                carregarVagas(res, rangesPermitidos);
            });
        } else {
            carregarVagas(res, ranges);
        }
    });

    function carregarVagas(resposta, rangesFiltrados) {
        db.all("SELECT availability_id, time_slot, status FROM appointments WHERE status != 'Cancelado'", [], (err2, bookings) => {
            if (err2 || !bookings) bookings = [];

            let finalSlots = [];
            rangesFiltrados.forEach(range => {
                // 🛑 REGRA 1: Verifica o total do DIA INTEIRO
                let totalNoDia = bookings.filter(b => b.availability_id === range.id).length;

                // Se o dia todo já preencheu as 20 vagas, nem calcula os horários, pula fora!
                if (totalNoDia >= range.max_slots) {
                    return;
                }

                let current = new Date(`2000-01-01T${range.start_time}`);
                let end = new Date(`2000-01-01T${range.end_time}`);

                while (current < end) {
                    let timeStr = current.toTimeString().substring(0,5);

                    // 🛑 REGRA 2: Verifica ESSE HORÁRIO de 15 minutos específico
                    let ocupantesNesseHorario = bookings.filter(b => b.availability_id === range.id && b.time_slot === timeStr).length;

                    // Só mostra o horário se tiver ZERO pessoas nele (Limite = 1)
                    if (ocupantesNesseHorario < 1) {
                        finalSlots.push({
                            availability_id: range.id,
                            date: range.date,
                            time: timeStr,
                            max_slots: range.max_slots,
                            available: 1 // Sempre 1 vaga por horário!
                        });
                    }
                    current.setMinutes(current.getMinutes() + 15);
                }
            });
            resposta.json({ status: "ok", data: finalSlots });
        });
    }
});
// ==========================================
// ROTA NOVA: EXCLUIR AGENDAMENTO DO HISTÓRICO
// ==========================================
app.delete('/api/schedule/delete-appointment/:id', (req, res) => {
    if (req.session.role !== 'admin' && req.session.role !== 'funcionario') {
        return res.status(403).json({ success: false, msg: 'Sem permissão' });
    }

    db.run("DELETE FROM appointments WHERE id = ?", [req.params.id], function(err) {
        if (err) return res.json({ success: false });
        res.json({ success: true });
    });
});

// ==================================================================
// ROTA: RESERVAR AGENDAMENTO (COM ENVIO DE CONFIRMAÇÃO NO ZAP 📲)
// ==================================================================
app.post('/api/schedule/book', (req, res) => {
    const { availability_id, date, time } = req.body;
    const client_id = req.session.userId;

    if (!client_id) return res.json({ success: false, msg: 'Sessão expirada. Faça login novamente.' });

    // A. Verifica se o cliente já tem agendamento no dia
    db.get(`SELECT ap.id FROM appointments ap JOIN availability av ON ap.availability_id = av.id
            WHERE ap.client_id = ? AND av.date = ? AND ap.status != 'Cancelado'`,
    [client_id, date], (err, hasBooking) => {
        if (hasBooking) return res.json({ success: false, msg: 'Você já tem um agendamento neste dia.' });

        // B. CHECAGEM 1: O dia inteiro já bateu as vagas máximas?
        db.get(`SELECT count(*) as totalDia FROM appointments WHERE availability_id = ? AND status != 'Cancelado'`,
        [availability_id], (err, rowTotal) => {
            db.get("SELECT max_slots FROM availability WHERE id = ?", [availability_id], (err, avail) => {
                if (!rowTotal || !avail) return res.json({success: false, msg: "Erro ao verificar vagas."});

                if (rowTotal.totalDia >= avail.max_slots) {
                    return res.json({ success: false, msg: 'Todas as vagas para este dia esgotaram!' });
                }

                // C. CHECAGEM 2: Alguém acabou de reservar esse exato horário?
                db.get(`SELECT count(*) as totalHorario FROM appointments WHERE availability_id = ? AND time_slot = ? AND status != 'Cancelado'`,
                [availability_id, time], (err, rowHorario) => {

                    if (rowHorario.totalHorario >= 1) {
                        return res.json({ success: false, msg: 'Outro cliente acabou de reservar este horário. Escolha outro!' });
                    }

                    // D. Salva o agendamento direto como Confirmado
                    db.run("INSERT INTO appointments (availability_id, client_id, time_slot, status) VALUES (?,?,?, 'Confirmado')",
                        [availability_id, client_id, time], function(err) {
                            if (err) return res.json({success: false, msg: "Erro ao salvar agendamento."});

                            const appointmentId = this.lastID;

                            // 🚀 INTEGRAÇÃO ZAP: Busca os dados do cliente e envia o comprovante de agendamento
                            db.get("SELECT name, phone FROM users WHERE id = ?", [client_id], (errUser, user) => {
                                if (user && user.phone) {
                                    // Formata a data de AAAA-MM-DD para DD/MM/AAAA
                                    const dataFormatada = date.includes('-') ? date.split('-').reverse().join('/') : date;

                                    const msgZap = `📅 *AGENDAMENTO CONFIRMADO!*\n\nOlá, *${user.name}*!\nSeu agendamento foi realizado com sucesso.\n\n📌 *Código:* #${appointmentId}\n🗓️ *Data:* ${dataFormatada}\n⏰ *Horário:* ${time}\n\nGuarde este comprovante!`;

                                    // Adiciona na fila do Zap para o microserviço enviar com segurança
                                    db.run("INSERT INTO zap_queue (numero, tipo, conteudo) VALUES (?, 'text', ?)", [user.phone, msgZap]);
                                }
                            });

                            res.json({
                                success: true,
                                msg: 'Agendamento confirmado automaticamente!',
                                appointmentId: appointmentId
                            });
                        }
                    );
                });
            });
        });
    });
});

// 5. Lista Agendamentos
app.get('/api/schedule/appointments', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    let sql = `SELECT ap.id, ap.status, ap.time_slot, av.date, u.name as client_name, u.phone as client_phone FROM appointments ap JOIN availability av ON ap.availability_id = av.id JOIN users u ON ap.client_id = u.id`;
    let params = [];
    if (!['admin', 'employee'].includes(req.session.role)) {
        sql += " WHERE ap.client_id = ?";
        params.push(req.session.userId);
    }
    sql += " ORDER BY av.date ASC, ap.time_slot ASC";
    db.all(sql, params, (err, rows) => {
        if (err) { console.log(err); return res.json([]); }
        res.json(rows || []);
    });
});

// 6. Ações (Status e Cancelar)
app.post('/api/schedule/status', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    if (!['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, msg: 'Sem permissão para alterar agendamentos.' });
    }
    const id = Number(req.body && req.body.id);
    const status = String((req.body && req.body.status) || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !status) {
        return res.status(400).json({ success: false, msg: 'Dados inválidos.' });
    }
    db.run('UPDATE appointments SET status = ? WHERE id = ?', [status, id], function (err) {
        res.json({ success: !err && this.changes > 0 });
    });
});
app.post('/api/schedule/cancel', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const id = Number(req.body && req.body.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, msg: 'Agendamento inválido.' });
    }
    db.run("UPDATE appointments SET status = 'Cancelado' WHERE id = ? AND client_id = ?", [id, req.session.userId], function (err) {
        res.json({ success: !err && this.changes > 0 });
    });
});

// ==========================================
// ROTA: BUSCAR ENCOMENDAS (AGORA LEVE E COMPLETA)
// ==========================================
app.get('/api/orders', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, error: 'Faça login para continuar.' });
    }
    // ✅ Adicionadas as colunas o.description, o.weight e o.price de volta!
    let sql = `SELECT
                o.id, o.code, o.status, o.lote, o.volumes, o.client_id, o.created_at,
                o.description, o.weight, o.price,
                (CASE WHEN o.proof_image IS NOT NULL AND o.proof_image != '' THEN 1 ELSE 0 END) as has_proof_image,
                u.name as client_name,
                u.phone as client_phone,
                u.email as client_email,
                i.nf_amount,
                i.freight_amount,
                COUNT(DISTINCT CASE WHEN i.status = 'pending' THEN i.id END) as pending_invoice_count,
                MAX(CASE WHEN i.status = 'pending' THEN i.id ELSE NULL END) as pending_invoice_id,
                MAX(CASE WHEN i.status = 'pending' THEN i.amount ELSE NULL END) as pending_invoice_amount,
                COALESCE(MAX(b.volumes), o.volumes, 1) as volumes_reais
               FROM orders o
               JOIN users u ON o.client_id = u.id
               LEFT JOIN boxes b ON b.order_id = o.id
               LEFT JOIN invoices i ON i.box_id = b.id
               WHERE (o.deleted = 0 OR o.deleted IS NULL)`;

    let params = [];

    if (!['admin', 'employee'].includes(req.session.role)) {
        sql += " AND o.client_id = ?";
        params.push(req.session.userId);
    }

    const maxOrders = Math.min(parseInt(req.query.limit, 10) || 1000, 5000);
    sql += " GROUP BY o.id ORDER BY o.id DESC LIMIT " + maxOrders;

    db.all(sql, params, (err, rows) => {
        if (err) return res.status(500).json({error: "Erro na base de dados ao buscar encomendas"});
        res.json(rows);
    });
});

// ==========================================
// ROTA NOVA: BUSCA A FOTO APENAS SE CLICAR NO BOTÃO
// ==========================================
app.get('/api/orders/:code/photo', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Faça login para continuar.' });
    }
    const orderCode = String(req.params.code || '').trim();
    if (!orderCode) {
        return res.status(400).json({ error: 'Código inválido.' });
    }
    const sql = 'SELECT client_id, proof_image FROM orders WHERE code = ? LIMIT 1';

    db.get(sql, [orderCode], (err, row) => {
        if (err) {
            console.error('Erro em GET /api/orders/:code/photo:', err.message);
            return res.status(500).json({ error: 'Erro ao buscar foto.' });
        }
        if (!row || !row.proof_image) {
            return res.status(404).json({ error: "Foto não encontrada" });
        }
        if (!['admin', 'employee'].includes(req.session.role) && String(row.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ error: 'Acesso negado a este comprovante.' });
        }
        res.json({ proof_image: row.proof_image });
    });
});
// ==========================================
// ROTA: BUSCAR BOXES (MOSTRA ATIVAS E NOVAS)
// ==========================================
app.get('/api/boxes', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    let sql = `SELECT
            boxes.*,
            users.name as client_name,
            orders.code as order_code,
            orders.status as order_status,
            orders.weight as order_weight,
            invoices.nf_amount,
            invoices.freight_amount
        FROM boxes
        JOIN users ON boxes.client_id = users.id
        LEFT JOIN orders ON boxes.order_id = orders.id
        LEFT JOIN invoices ON boxes.id = invoices.box_id
        WHERE (boxes.deleted = 0 OR boxes.deleted IS NULL)`; // <-- MÁGICA: Aceita 0 ou vazio (NULL)

    let params = [];

    const isStaff = ['admin', 'employee'].includes(req.session.role);
    if (!isStaff) {
        sql += " AND boxes.client_id = ?";
        params.push(req.session.userId);
    }

    db.all(sql, params, (err, rows) => {
        if (err) {
            console.error('Erro em GET /api/boxes:', err.message);
            return res.status(500).json({ success: false, msg: 'Erro ao carregar caixas.' });
        }
        res.json(rows || []);
    });
});

// ROTA DO PAINEL FINANCEIRO (Junta Encomendas e Faturas com Lotes)
app.get('/api/finances/all', async (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const isAdminOrEmployee = req.session.role === 'admin' || req.session.role === 'employee';
    if (!isAdminOrEmployee) {
        return res.status(403).json({ success: false, msg: 'Acesso restrito à equipe.' });
    }

    try {
        // 1. Busca Encomendas (Agora puxando o lote direto da tabela orders ou boxes)
        const orders = await new Promise((resolve, reject) => {
            const sql = `SELECT
                            o.code as id_code,
                            'Encomenda' as type,
                            u.name as client_name,
                            o.description,
                            o.weight,
                            o.status,
                            COALESCE(MAX(b.volumes), o.volumes, 1) as volumes,
                            COALESCE(b.lote, o.lote, 'Sem Lote') as lote -- 🚀 CORREÇÃO AQUI
                         FROM orders o
                         JOIN users u ON o.client_id = u.id
                         LEFT JOIN boxes b ON b.order_id = o.id
                         GROUP BY o.id
                         ORDER BY o.id DESC`;
            db.all(sql, [], (err, rows) => {
                if (err) reject(err); else resolve(rows);
            });
        });

        // 2. Busca Faturas do Financeiro (Agora puxando o lote direto da tabela boxes ou orders)
        const invoices = await new Promise((resolve, reject) => {
            const sql = `SELECT
                            o.code as id_code,
                            'Fatura' as type,
                            u.name as client_name,
                            'Caixa ' || b.box_code as description,
                            NULL as weight,
                            i.status,
                            COALESCE(b.volumes, o.volumes, 1) as volumes,
                            COALESCE(b.lote, o.lote, 'Sem Lote') as lote -- 🚀 CORREÇÃO AQUI
                         FROM invoices i
                         LEFT JOIN users u ON i.client_id = u.id
                         LEFT JOIN boxes b ON i.box_id = b.id
                         LEFT JOIN orders o ON b.order_id = o.id
                         ORDER BY i.id DESC`;
            db.all(sql, [], (err, rows) => {
                if (err) reject(err); else resolve(rows);
            });
        });

        const combined = [...orders, ...invoices];
        res.json(combined);

    } catch (err) {
        console.error("Erro na rota /api/finances/all:", err);
        res.status(500).json({ error: "Erro ao gerar relatório financeiro" });
    }
});
// =======================================================
// 🏷️ ARQUIVAR ETIQUETAS (LIMPAR A TELA COM SEGURANÇA)
// =======================================================
app.post('/api/labels/bulk-delete', (req, res) => {
    // Proteção de segurança
    if (!req.session || req.session.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    const { items } = req.body;
    if (!items || items.length === 0) return res.json({ success: true });

    let concluidos = 0;
    let houveErro = false;

    items.forEach(item => {
        const tabela = item.type === 'box' ? 'boxes' : 'orders';

        // 🛡️ A MÁGICA: Apenas carimba como impressa em vez de apagar do sistema
        db.run(`UPDATE ${tabela} SET label_printed = 1 WHERE id = ?`, [item.id], (err) => {
            if (err) {
                console.error(`Erro ao arquivar etiqueta na tabela ${tabela}:`, err);
                houveErro = true;
            }

            concluidos++;
            if (concluidos === items.length) {
                if (houveErro) {
                    res.json({ success: false, message: 'Erro ao arquivar algumas etiquetas.' });
                } else {
                    res.json({ success: true });
                }
            }
        });
    });
});
// --- ROTA CORRIGIDA: CRIAR ENCOMENDA (COM CAÇA-FANTASMAS DA LIXEIRA ANTIGA) ---
app.post('/api/orders/create', (req, res) => {
const { client_id, code, description, weight, status, lote } = req.body;

    // Removemos espaços vazios que possam ter sido digitados sem querer
    const cleanCode = code.trim();

    // 1. Verifica se o código já existe (agora puxando a coluna 'deleted' também)
    db.get("SELECT id, deleted FROM orders WHERE LOWER(code) = LOWER(?)", [cleanCode], (err, existingOrder) => {
        if (err) return res.json({ success: false, msg: err.message });

        // Se achou o código no banco...
        if (existingOrder) {
            // Se ele for um FANTASMA da lixeira antiga (deleted = 1)
            if (existingOrder.deleted === 1) {
                console.log(`Limpando fantasma antigo: Liberando o código ${cleanCode}`);
                // Apaga ele DE VERDADE do banco de dados para liberar espaço!
                db.run("DELETE FROM orders WHERE id = ?", [existingOrder.id], (err) => {
                    if (err) return res.json({ success: false, msg: "Erro ao limpar fantasma." });
                    salvarNovaEncomenda(); // O caminho está livre, salva a nova!
                });
                return; // Pausa aqui para esperar o DELETE terminar
            }
            // Se ele NÃO for fantasma (estiver ativo na tela), BLOQUEIA!
            else {
                return res.json({ success: false, msg: `❌ O código "${cleanCode}" já existe e está ATIVO no sistema! Digite um código diferente.` });
            }
        }

        // 2. Se o código não existir de jeito nenhum, salva direto
        salvarNovaEncomenda();

        // ---------------------------------------------------------
        // FUNÇÃO INTERNA PARA SALVAR A ENCOMENDA NO BANCO
        // ---------------------------------------------------------
        function salvarNovaEncomenda() {
            db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (err, row) => {
                const pricePerKg = row ? parseFloat(row.value) : 0;
                const totalPrice = (parseFloat(weight) * pricePerKg).toFixed(2);

                // MÁGICA: Define 'Sem Lote' caso o admin esqueça de selecionar
                const loteFinal = lote || 'Sem Lote';

                console.log(`Criando encomenda: ${weight}kg * R$${pricePerKg} = R$${totalPrice} | Lote: ${loteFinal}`);

                // ADICIONAMOS A COLUNA 'lote' NO INSERT
                const sql = `INSERT INTO orders (client_id, code, description, weight, status, price, lote) VALUES (?, ?, ?, ?, ?, ?, ?)`;

                db.run(sql, [client_id, cleanCode, description, weight, status, totalPrice, loteFinal], function(err) {
                    if (err) {
                        return res.json({ success: false, msg: err.message });
                    }

                    // 🔔 NOTIFICAÇÃO NA TELA + GMAIL DO CLIENTE
                    enviarNotificacaoNaTela(client_id, "📦 Nova Encomenda Registrada!", "Sua encomenda foi registrada no sistema. Clique para conferir os detalhes.", "/dashboard-client.html");

                    db.get("SELECT name, email, phone FROM users WHERE id = ?", [client_id], (errCli, cli) => {
                        if (!errCli && cli && cli.email) {
                            sendEmailHtml(
                                cli.email,
                                `📦 Nova Encomenda Registrada — Código ${cleanCode}`,
                                "Nova Encomenda Cadastrada",
                                `Olá <strong>${cli.name}</strong>,<br><br>Sua encomenda foi registrada com sucesso na <strong>Mané Cargo</strong>:<br>• <strong>Código:</strong> ${cleanCode}<br>• <strong>Descrição:</strong> ${description || 'Encomenda Internacional'}<br>• <strong>Peso:</strong> ${weight} kg<br>• <strong>Envio/Lote:</strong> ${loteFinal}<br>• <strong>Status Atual:</strong> ${status}`
                            );
                        }
                    });

                    res.json({ success: true, id: this.lastID });
                });
            });
        }
    });
});
// --- ROTA CORRIGIDA: EDITAR ENCOMENDA ---
app.put('/api/orders/:id', (req, res) => {
    // Bloqueia se for cliente tentando editar
    if (!['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, msg: 'Sem permissão' });
    }

    const { code, description, weight, status, lote } = req.body;
    const id = req.params.id;
    const cleanCode = code ? code.trim() : '';

    // Remove eventual fantasma deleted=1 com o mesmo codigo antes de atualizar
    db.run("DELETE FROM orders WHERE LOWER(code) = LOWER(?) AND deleted = 1 AND id != ?", [cleanCode, id], () => {
    db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (err, row) => {
        const pricePerKg = row ? parseFloat(row.value) : 0;
        const newPrice = (parseFloat(weight) * pricePerKg).toFixed(2);

        const loteFinal = lote || 'Sem Lote';

        // ADICIONAMOS O LOTE NO UPDATE
        const sql = `UPDATE orders SET code = ?, description = ?, weight = ?, status = ?, price = ?, lote = ? WHERE id = ?`;

        db.run(sql, [cleanCode, description, weight, status, newPrice, loteFinal, id], function(err) {
            if (err) return res.json({ success: false, msg: err.message });
            res.json({ success: true });
        });
    });
    });
});
// ==========================================
// ROTA: PUXAR PRODUTOS PARA LISTA DE EMBARQUE
// ==========================================
app.get('/api/manifest', (req, res) => {
    // Busca tudo: products E lote dos Boxes + description E lote das Encomendas!
    const sql = `
        SELECT products as items, lote FROM boxes WHERE deleted = 0 AND products IS NOT NULL AND products != ''
        UNION ALL
        SELECT description as items, lote FROM orders WHERE deleted = 0 AND description IS NOT NULL AND description != ''
    `;

    db.all(sql, [], (err, rows) => {
        if (err) return res.json({ success: false, msg: "Erro ao buscar itens no banco." });
        res.json({ success: true, data: rows });
    });
});
// ==============================================================
// ROTA: ATUALIZAR STATUS INDIVIDUAL (COM WHATSAPP E PAINEL)
// ==============================================================
app.post('/api/orders/update', (req, res) => {
    // Verifica segurança
    if (!req.session.userId || !['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, message: "Acesso Negado." });
    }

    const { id, status } = req.body;

    if (!id || !status) {
        return res.status(400).json({ success: false, message: "Dados incompletos." });
    }

    // 1. Atualiza o status no banco de dados
    db.run("UPDATE orders SET status = ? WHERE id = ?", [status, id], function(err) {
        if (err) {
            console.error("Erro ao atualizar status individual:", err);
            return res.status(500).json({ success: false, message: "Erro no servidor." });
        }

        // 2. Responde rápido para a tela do Admin atualizar a tabela imediatamente
        res.json({ success: true });

        // ==========================================================
        // 3. MOTO DO WHATSAPP & PAINEL DO CLIENTE (Idêntico ao envio em massa)
        // ==========================================================
        const sqlSelect = `
            SELECT o.code, o.description, u.id as client_id, u.name, u.phone, u.email
            FROM orders o
            JOIN users u ON o.client_id = u.id
            WHERE o.id = ?
        `;

        db.get(sqlSelect, [id], async (err, row) => {
            if (err || !row) return console.error("Erro ao buscar dados do cliente para Zap individual:", err);

            const desc = row.description ? row.description : 'Sua encomenda';

            // --- A) NOTIFICAÇÃO NO PAINEL DO CLIENTE ---
            const tituloAviso = "Atualização de Encomenda";
            const msgAviso = `Sua encomenda ${row.code} mudou para: ${status}`;
            db.run("INSERT INTO notifications (user_id, title, message, is_read) VALUES (?, ?, ?, 0)",
                  [row.client_id, tituloAviso, msgAviso], function(err) {});

            // --- B) DISPARO DE GMAIL PARA O CLIENTE ---
            if (row.email) {
                sendEmailHtml(
                    row.email,
                    `📦 Atualização da Encomenda ${row.code}: ${status}`,
                    "Atualização de Status",
                    `Olá <strong>${row.name}</strong>,<br><br>Sua encomenda (<strong>${desc}</strong> — Código <strong>${row.code}</strong>) teve o status atualizado para:<br><br><span style="display:inline-block; background:#0b4da2; color:#fff; padding:6px 14px; border-radius:6px; font-weight:bold;">${status}</span>`
                );
            }

            // --- C) DISPARO DE WHATSAPP VIA FILA (PADRÃO FATURA) ---
            if (row.phone) {
                const zapMsg = `Olá, *${row.name}*! 👋\n\nUma atualização importante na Mané Cargo para o seu envio (*${desc}* / Código: *${row.code}*).\n\n📦 *Novo Status:* ${status}\n\nAcesse o seu painel agora para acompanhar todas as atualizações:\n\n🔗 ${process.env.BASE_URL || 'https://manecargo.com'}`;
                enfileirarZapTexto(row.phone, zapMsg);
            } else {
                console.log(`⚠️ [ZAP INDIVIDUAL] Cliente ${row.name} não notificado: Sem telefone cadastrado.`);
            }
        });
    });
});

app.post('/api/boxes/create', (req, res) => {
    // Agora pegamos o 'lote' também
    const {client_id, order_id, box_code, products, amount, lote} = req.body;

    // A MÁGICA AQUI: Transforma em maiúsculo e tira os espaços!
    const cleanBoxCode = box_code ? box_code.trim().toUpperCase() : '';
    const loteFinal = lote || 'Sem Lote'; // Se vier vazio, põe "Sem Lote"

    // Adicionamos a coluna lote no INSERT
    db.run(
        "INSERT INTO boxes (client_id, order_id, box_code, products, amount, lote) VALUES (?,?,?,?,?,?)",
        [client_id, order_id, cleanBoxCode, products, amount, loteFinal],
        (err) => res.json({success: !err, msg: err ? err.message : null})
    );
});

// ROTA NOVA: Salvar a quantidade de volumes (Para Encomendas e Caixas)
app.post('/api/update-volumes', (req, res) => {
    const { id, type, volumes } = req.body;

    if (type === 'box') {
        db.run("UPDATE boxes SET volumes = ? WHERE id = ?", [volumes, id], (err) => res.json({ success: !err }));
    } else {
        db.run("UPDATE orders SET volumes = ? WHERE id = ?", [volumes, id], (err) => res.json({ success: !err }));
    }
});

// --- ROTA: Atualizar Usuário ---
app.post('/api/user/update', upload.single('profile_pic'), (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Sessão expirada. Faça login novamente.' });
    }

    const name = String((req.body && req.body.name) || '').trim();
    const phone = String((req.body && req.body.phone) || '').trim();
    const email = String((req.body && req.body.email) || '').trim();
    if (!name || !email) {
        return res.status(400).json({ success: false, message: 'Nome e e-mail são obrigatórios.' });
    }
    const userId = req.session.userId;
    const sql = req.file
        ? 'UPDATE users SET name=?, phone=?, email=?, profile_pic=? WHERE id=?'
        : 'UPDATE users SET name=?, phone=?, email=? WHERE id=?';
    const params = req.file
        ? [name, phone, email, req.file.filename, userId]
        : [name, phone, email, userId];

    db.run(sql, params, function (err) {
        if (err) {
            console.error('Erro ao atualizar:', err);
            if (err.code === 'SQLITE_CONSTRAINT' || /UNIQUE/i.test(err.message || '')) {
                return res.status(409).json({ success: false, message: 'Este e-mail já está em uso por outra conta.' });
            }
            return res.status(500).json({ success: false, message: 'Erro no banco de dados.' });
        }

        if (!req.session.user) req.session.user = { id: userId };
        req.session.user.name = name;
        req.session.user.email = email;
        req.session.user.phone = phone;
        if (req.file) req.session.user.profile_pic = req.file.filename;

        res.json({
            success: true,
            message: 'Perfil atualizado com sucesso!',
            newProfilePic: req.session.user.profile_pic || null
        });
    });
});
app.post('/api/clients/toggle', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Faça login para continuar.' });
    }
    if (!['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, message: 'Sem permissão para alterar status de clientes.' });
    }
    const id = Number(req.body && req.body.id);
    const active = req.body && Number(req.body.active) ? 1 : 0;
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: 'Cliente inválido.' });
    }
    db.run('UPDATE users SET active = ? WHERE id = ?', [active, id], function (err) {
        if (err) return res.status(500).json({ success: false, message: 'Erro ao atualizar cliente.' });
        res.json({ success: this.changes > 0 });
    });
});
// --- ROTA DE PREÇO (CONFIGURAÇÃO) ---
app.get('/api/config/price', (req, res) => {
    db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (err, row) => {
        res.json({ price: row ? row.value : 0 });
    });
});

app.post('/api/config/price', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    const price = Number(String(req.body && req.body.price != null ? req.body.price : '').replace(',', '.'));
    if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ success: false, msg: 'Informe um preço válido maior ou igual a zero.' });
    }

    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('price_per_kg', ?)", [price], (err) => {
        if (err) {
            console.error('Erro ao salvar preço:', err);
            return res.status(500).json({ success: false, msg: 'Erro ao salvar preço.' });
        }
        res.json({ success: true, price });
    });
});
app.post('/api/videos/upload', (req, res) => {
    try {
        if (!fs.existsSync(videosFolder)) {
            fs.mkdirSync(videosFolder, { recursive: true });
        }
    } catch (_) {}

    uploadVideo.single('video')(req, res, (uploadErr) => {
        if (uploadErr) {
            console.error('❌ [VIDEO UPLOAD] Erro no Multer:', uploadErr.message);
            const msgErro = uploadErr.code === 'LIMIT_FILE_SIZE'
                ? 'O vídeo excedeu o limite máximo de 80MB. Grave um vídeo mais curto.'
                : (uploadErr.message || 'Falha ao receber o arquivo de vídeo.');
            return res.status(400).json({ success: false, msg: msgErro });
        }

        if (!req.file || req.file.size === 0) {
            if (req.file && req.file.path) { try { fs.unlinkSync(req.file.path); } catch (_) {} }
            return res.status(400).json({ success: false, msg: 'O arquivo de vídeo veio vazio (0 bytes). Tente gravar novamente.' });
        }

        const { client_id, description, order_code } = req.body;
        if (!client_id) {
            try { fs.unlinkSync(req.file.path); } catch (_) {}
            return res.status(400).json({ success: false, msg: 'Cliente/Encomenda não identificado.' });
        }

        const videoOriginal = req.file.path;
        const baseName = path.parse(req.file.filename).name;
        const nomeArquivoMp4 = `${baseName}-final.mp4`;
        const videoConvertidoMp4 = path.join(videosFolder, nomeArquivoMp4);

        const finalizarSalvarVideo = (arquivoFinalNome, caminhoFinalMp4) => {
            db.run(
                "INSERT INTO videos (client_id, order_code, filename, description) VALUES (?, ?, ?, ?)",
                [client_id, order_code || '', arquivoFinalNome, description || 'Vídeo de Conferência'],
                function(err) {
                    if (err) {
                        console.error('❌ [VIDEO DB] Erro ao salvar vídeo no banco:', err.message);
                        return res.status(500).json({ success: false, msg: 'Erro ao salvar registro do vídeo no banco.' });
                    }

                    if (typeof enviarNotificacaoNaTela === 'function') {
                        enviarNotificacaoNaTela(
                            client_id,
                            "🎥 Novo Vídeo Disponível!",
                            "Acabamos de enviar um vídeo mostrando os detalhes da sua encomenda.",
                            "/dashboard-client.html"
                        );
                    }

                    // Responde imediatamente ao painel com sucesso
                    res.json({ success: true, filename: arquivoFinalNome });

                    // Dispara automaticamente pelo Gmail (com anexo MP4) + WhatsApp em segundo plano
                    db.get("SELECT name, phone, email FROM users WHERE id = ?", [client_id], async (errU, user) => {
                        if (errU || !user) return;

                        const firstName = String(user.name || 'Cliente').split(' ')[0];
                        const descFinal = description || 'Vídeo de conferência';
                        const refText = order_code ? ` (Ref: *${order_code}*)` : '';
                        const portalUrl = process.env.BASE_URL || 'https://manecargo.com';
                        const videoDirectUrl = `${portalUrl}/uploads/videos/${arquivoFinalNome}`;
                        const fileStats = fs.existsSync(caminhoFinalMp4) ? fs.statSync(caminhoFinalMp4) : null;

                        // 1) Envio automático pelo GMAIL do cliente (anexa o MP4 se <= 15MB)
                        if (user.email && process.env.EMAIL_USER && process.env.EMAIL_PASS) {
                            try {
                                const podeAnexarEmail = fileStats && fileStats.size > 0 && fileStats.size <= 15 * 1024 * 1024;
                                const mailOptions = {
                                    from: `"Mané Cargo Logística" <${process.env.EMAIL_USER}>`,
                                    to: user.email,
                                    subject: `🎥 Vídeo da sua Encomenda${order_code ? ' — ' + order_code : ''} | Mané Cargo`,
                                    html: `
                                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
                                        <div style="background: #0b4da2; padding: 20px; text-align: center;">
                                            <h1 style="color: #f5c518; margin: 0; font-size: 22px;">MANÉ CARGO</h1>
                                            <p style="color: #fff; font-size: 11px; margin: 4px 0 0;">LOGÍSTICA INTERNACIONAL</p>
                                        </div>
                                        <div style="padding: 25px; background: #fff; color: #1e293b;">
                                            <h2 style="color: #0b4da2; margin-top: 0;">Vídeo de Conferência Disponível</h2>
                                            <p style="font-size: 15px; line-height: 1.6;">Olá <strong>${user.name}</strong>,</p>
                                            <p style="font-size: 15px; line-height: 1.6;">Gravamos um novo vídeo mostrando os detalhes da sua encomenda:</p>
                                            <div style="background: #f8fafc; border-left: 4px solid #0b4da2; padding: 12px 16px; margin: 16px 0; font-size: 14px;">
                                                <strong>Encomenda:</strong> ${order_code || '-'}<br>
                                                <strong>Detalhes:</strong> ${descFinal}
                                            </div>
                                            <p style="font-size: 14px; color: #475569;">
                                                ${podeAnexarEmail ? 'O vídeo MP4 está anexado diretamente neste e-mail para você assistir ou baixar.' : 'Clique no botão abaixo para assistir ao vídeo em alta velocidade:'}
                                            </p>
                                            <div style="margin-top: 22px; text-align: center;">
                                                <a href="${videoDirectUrl}" style="background: #059669; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block; margin-right: 8px;">▶ Assistir Vídeo Online</a>
                                                <a href="${portalUrl}" style="background: #0b4da2; color: #f5c518; padding: 12px 20px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Acessar Painel</a>
                                            </div>
                                        </div>
                                    </div>`,
                                    attachments: podeAnexarEmail
                                        ? [{ filename: `Video_ManeCargo_${order_code || 'Encomenda'}.mp4`, path: caminhoFinalMp4, contentType: 'video/mp4' }]
                                        : []
                                };
                                await transporter.sendMail(mailOptions);
                                console.log(`📧 [VIDEO GMAIL] Vídeo enviado por e-mail para ${user.email}${podeAnexarEmail ? ' (com anexo MP4)' : ' (com link)'}`);
                            } catch (mailVidErr) {
                                console.error('❌ [VIDEO GMAIL] Erro ao enviar vídeo por Gmail:', mailVidErr.message);
                            }
                        }

                        // 2) Envio automático pelo WHATSAPP (Streaming direto do disco sem estourar RAM)
                        if (!user.phone) {
                            console.log(`⚠️ [VIDEO ZAP] Cliente ${user.name} não possui telefone cadastrado.`);
                            return;
                        }

                        try {
                            let cleanPhone = String(user.phone).replace(/\D/g, '');
                            if ((cleanPhone.length === 10 || cleanPhone.length === 11) && !cleanPhone.startsWith('55') && !cleanPhone.startsWith('351') && !cleanPhone.startsWith('245')) {
                                cleanPhone = '55' + cleanPhone;
                            }
                            if (cleanPhone.length < 8) return;

                            const captionText = `Olá *${firstName}*! 📦🎬\n\nSegue o vídeo da sua encomenda na *Mané Cargo*${refText}:\n\n_${descFinal}_\n\n🔗 ${portalUrl}`;

                            if (fileStats && fileStats.size > 0 && fileStats.size <= 25 * 1024 * 1024) {
                                const isLocalZap = /^http:\/\/(127\.0\.0\.1|localhost):3001/.test(ZAP_API_URL);
                                const payloadZap = isLocalZap
                                    ? {
                                        numero: cleanPhone,
                                        tipo: 'video',
                                        arquivoPath: path.resolve(caminhoFinalMp4),
                                        fileName: arquivoFinalNome,
                                        mimetype: 'video/mp4',
                                        legenda: captionText
                                    }
                                    : {
                                        numero: cleanPhone,
                                        tipo: 'video',
                                        arquivoBase64: fs.readFileSync(caminhoFinalMp4).toString('base64'),
                                        fileName: arquivoFinalNome,
                                        mimetype: 'video/mp4',
                                        legenda: captionText
                                    };

                                const zapRes = await fetch(`${ZAP_API_URL}/api/enviar`, {
                                    method: 'POST',
                                    headers: {
                                        'Content-Type': 'application/json',
                                        'Authorization': `Bearer ${ZAP_SECRET}`
                                    },
                                    body: JSON.stringify(payloadZap)
                                });
                                const zapData = await zapRes.json().catch(() => ({}));
                                if (zapRes.ok && zapData.success) {
                                    console.log(`🎥 [VIDEO ZAP] Vídeo enviado com sucesso para ${cleanPhone} (${user.name})!`);
                                } else {
                                    console.warn(`⚠️ [VIDEO ZAP] Falha imediata (${zapData.error || zapRes.status}). Enfileirando link...`);
                                    enfileirarZapTexto(cleanPhone, `${captionText}\n\n▶️ Assista aqui: ${videoDirectUrl}`);
                                }
                            } else {
                                enfileirarZapTexto(cleanPhone, `${captionText}\n\n▶️ Assista ao vídeo no painel: ${videoDirectUrl}`);
                            }
                        } catch (zapErr) {
                            console.error('❌ [VIDEO ZAP] Erro ao enviar vídeo no WhatsApp:', zapErr.message);
                        }
                    });
                }
            );
        };

        // Conversão universal de alta velocidade e baixo peso (H.264 + AAC + faststart)
        ffmpeg(videoOriginal)
            .outputOptions([
                '-threads 2',
                '-preset veryfast',
                '-crf 27',
                '-maxrate 900k',
                '-bufsize 1800k',
                "-vf scale='min(640,iw)':-2",
                '-c:v libx264',
                '-profile:v baseline',
                '-level 3.1',
                '-pix_fmt yuv420p',
                '-c:a aac',
                '-b:a 64k',
                '-ar 44100',
                '-movflags +faststart'
            ])
            .save(videoConvertidoMp4)
            .on('end', () => {
                fs.unlink(videoOriginal, () => {});
                finalizarSalvarVideo(nomeArquivoMp4, videoConvertidoMp4);
            })
            .on('error', (errFf) => {
                console.warn('⚠️ [FFMPEG] Usando fallback do arquivo original:', errFf.message);
                finalizarSalvarVideo(req.file.filename, videoOriginal);
            });
    });
});
// 2. Listar Vídeos (COM LOTES CORRIGIDOS! 🚀)
app.get('/api/videos/list', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Faça login para continuar.' });
    }
    if (!['admin', 'employee'].includes(req.session.role)) {
        db.all("SELECT * FROM videos WHERE client_id = ? ORDER BY id DESC", [req.session.userId], (err, rows) => {
            if (err) {
                console.error('Erro ao buscar vídeos do cliente:', err);
                return res.status(500).json({ error: 'Erro ao buscar vídeos' });
            }
            res.json(rows || []);
        });
    } else {
        // 🚀 O ADMIN AGORA BUSCA O LOTE FAZENDO A BUSCA NO LUGAR CERTO!
        db.all(`SELECT
                    videos.*,
                    users.name as client_name,
                    COALESCE(b.lote, o.lote, 'Sem Lote') as lote -- 🚀 A CORREÇÃO ESTÁ AQUI
                FROM videos
                LEFT JOIN users ON videos.client_id = users.id
                LEFT JOIN orders o ON videos.order_code = o.code
                LEFT JOIN boxes b ON b.order_id = o.id
                ORDER BY videos.id DESC`, (err, rows) => {
            if (err) {
                console.error("Erro ao buscar vídeos:", err);
                return res.status(500).json({ error: "Erro ao buscar vídeos" });
            }
            res.json(rows);
        });
    }
});
// ==============================================================
// 🗑️ ROTA: DELETAR VÍDEO (BANCO DE DADOS E ARQUIVO FÍSICO)
// ==============================================================
app.post('/api/videos/delete', (req, res) => {
    // 1. Segurança: Só Admin e Funcionário podem deletar vídeos
    if (req.session.role !== 'admin' && req.session.role !== 'employee' && req.session.role !== 'funcionario') {
        return res.status(403).json({ success: false, msg: "Acesso Negado." });
    }

    const { id } = req.body;

    if (!id) {
        return res.status(400).json({ success: false, msg: "ID do vídeo não fornecido." });
    }

    // 2. Busca o nome do arquivo no banco para deletar o arquivo físico também
    db.get("SELECT filename FROM videos WHERE id = ?", [id], (err, video) => {
        if (err) {
            console.error("Erro ao buscar vídeo para exclusão:", err);
            return res.status(500).json({ success: false, msg: "Erro interno ao buscar o vídeo." });
        }

        if (!video) {
            return res.status(404).json({ success: false, msg: "Vídeo não encontrado no banco." });
        }

        // 3. Deleta o registro do banco de dados
        db.run("DELETE FROM videos WHERE id = ?", [id], (errDb) => {
            if (errDb) {
                console.error("Erro ao deletar vídeo do banco:", errDb);
                return res.status(500).json({ success: false, msg: "Erro ao excluir do banco de dados." });
            }

            // 4. Deleta o arquivo MP4 físico do servidor para não lotar o HD
            // * Ajuste "uploads/videos" se a sua pasta tiver outro nome (como "public/videos")
            const videoPath = path.join(videosFolder, video.filename);

            fs.unlink(videoPath, (errFs) => {
                if (errFs) {
                    console.log(`⚠️ Arquivo de vídeo já não existia na pasta, mas foi removido do banco: ${video.filename}`);
                } else {
                    console.log(`🗑️ ✅ Vídeo apagado com sucesso do HD e do Banco: ${video.filename}`);
                }
            });

            // Retorna o sucesso para a tela fechar o modal ou recarregar
            res.json({ success: true, msg: "Vídeo excluído com sucesso!" });
        });
    });
});

// 👉 Caso o seu front-end use o método HTTP DELETE ao invés de POST (ex: fetch('/api/videos/delete/1', {method: 'DELETE'}))
// Coloque esta rota curinga abaixo também só por segurança:
app.delete('/api/videos/delete/:id', (req, res) => {
    req.body.id = req.params.id; // Joga o ID para o body
    app._router.handle(req, res); // Reaproveita a lógica do POST acima
});
// ==========================================
// 🗑️ APAGAR VÁRIOS VÍDEOS DE UMA VEZ
// ==========================================
app.post('/api/videos/delete-bulk', (req, res) => {
    // Bloqueia clientes
    if (!['admin', 'employee'].includes(req.session.role)) return res.status(403).json({ success: false, msg: "Acesso negado" });

    // Recebe a lista de vídeos: [{id: 1, filename: '...'}, {id: 2, filename: '...'}]
    const { videos } = req.body;

    if (!videos || videos.length === 0) return res.json({ success: true });

    // Pega só os IDs
    const ids = videos.map(v => v.id);
    const placeholders = ids.map(() => '?').join(',');

    // Apaga do Banco de Dados
    db.run(`DELETE FROM videos WHERE id IN (${placeholders})`, ids, function(err) {
        if (err) {
            console.error("Erro ao apagar vários vídeos:", err);
            return res.json({ success: false, msg: "Erro no banco de dados." });
        }

        // Apaga os ficheiros físicos do disco para libertar espaço!
        videos.forEach(v => {
            try {
                fs.unlinkSync(path.join(videosFolder, v.filename));
            } catch(e) {
                // Se o ficheiro já não existir, ignora
            }
        });

        res.json({ success: true, count: ids.length });
    });
});
// ==========================================
// ROTA: VERIFICAR SE O VALOR JÁ EXISTE PENDENTE (ALERTA VERMELHO DA CICÍ)
// ==========================================
app.get('/api/invoices/check_amount', (req, res) => {
    const valor = req.query.amount;

    if (!valor) return res.json({ conflito: false });

    // Procura na tabela de faturas se já existe alguma pendente com este valor exato
    const sql = `SELECT COUNT(*) as total FROM invoices WHERE amount = ? AND status = 'pending'`;

    db.get(sql, [valor], (err, row) => {
        if (err) {
            console.error("Erro ao verificar valor da fatura:", err);
            return res.status(500).json({ erro: "Erro interno" });
        }

        if (row && row.total > 0) {
            res.json({ conflito: true }); // Opa, achou conflito!
        } else {
            res.json({ conflito: false }); // Caminho livre!
        }
    });
});
// ==========================================
// ROTA: CRIAR FATURA (PIX MANUAL) E AVISAR CLIENTE
// ==========================================
app.post('/api/invoices/create', async (req, res) => {

    if(req.session.role !== 'admin' && req.session.role !== 'employee' && req.session.role !== 'funcionario') {
        return res.status(403).json({msg: 'Sem permissão para criar faturas'});
    }

    const { client_id, box_id, amount, description, email, nf_amount, freight_amount } = req.body;

    try {
        db.run(`INSERT INTO invoices (client_id, box_id, amount, description, status, nf_amount, freight_amount)
                VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
                [client_id, box_id, amount, description, nf_amount || 0, freight_amount || amount],
                function(err) {
                    if(err) {
                        console.error("Erro SQL ao criar fatura:", err);
                        return res.json({success: false, msg: 'Erro ao salvar fatura'});
                    }

                    enviarNotificacaoNaTela(client_id, "Nova Fatura Gerada 🧾", "Uma nova fatura acabou de ser disponibilizada no seu painel. Clique para pagar.", "/dashboard-client.html");

                    // BUSCA O NOME E O TELEFONE DO CLIENTE NO BANCO
                    db.get("SELECT name, phone FROM users WHERE id = ?", [client_id], async (e, u) => {
                        const name = u ? u.name : 'Cliente';
                        const phone = u ? u.phone : null;

                        // 1. ENVIA O EMAIL
                        if (email) {
                            const subject = `Nova Fatura Pendente: R$ ${amount}`;
                            const title = "Pagamento Pendente";
                            const msg = `Olá, <strong>${name}</strong>.<br><br>
                                         Uma nova fatura foi gerada para o seu envio: <strong>${description}</strong>.<br>
                                         Valor a pagar: <strong>R$ ${amount}</strong><br><br>
                                         Acesse o seu painel de cliente na Mané Cargo para ver as opções de pagamento (PIX ou EcoBank) e anexar o seu comprovante.<br><br>
                                         <a href="${process.env.BASE_URL || 'https://manecargo.com'}" style="background:#0b4da2; color:#fff; padding:12px 25px; text-decoration:none; font-weight:bold; font-size:16px; border-radius:5px;">ACESSAR PAINEL</a>`;

                            sendEmailHtml(email, subject, title, msg);
                        }

                        // 2. ENVIA O WHATSAPP VIA MICROSERVIÇO (ZAP API)
                        if (phone) {
                            try {
                                let cleanPhone = phone.replace(/\D/g, '');
                                const zapMsg = `Olá, *${name}*! 👋\n\nUma nova fatura foi gerada na Mané Cargo para o seu envio (*${description}*).\n\n💰 *Valor Total:* R$ ${amount}\n\nAcesse o seu painel agora para efetuar o pagamento via PIX ou EcoBank e anexar o seu comprovante:\n\n🔗 ${process.env.BASE_URL || 'https://manecargo.com'}`;

                                fetch(`${ZAP_API_URL}/api/enviar`, {
                                    method: 'POST',
                                    headers: {
                                        'Content-Type': 'application/json',
                                        'Authorization': `Bearer ${ZAP_SECRET}`
                                    },
                                    body: JSON.stringify({
                                        numero: cleanPhone,
                                        tipo: 'texto',
                                        texto: zapMsg
                                    })
                                })
                                .then(r => r.json())
                                .then(resZap => {
                                    if(resZap.success) {
                                        console.log(`✅ [ZAP API] Avisado cliente ${cleanPhone} sobre nova fatura.`);
                                    } else {
                                        console.log(`⚠️ [ZAP API] Falha no envio: ${resZap.msg || resZap.error}`);
                                    }
                                })
                                .catch(err => console.error("❌ Erro na requisição Zap API:", err.message));

                            } catch (zapErr) {
                                console.error("❌ Erro ao enviar Zap da fatura:", zapErr.message);
                            }
                        } else {
                            console.log("⚠️ [ZAP] Cliente sem telefone cadastrado.");
                        }
                    });

                    res.json({success: true});
                });

    } catch (error) {
        console.error("Erro interno ao criar fatura:", error);
        res.status(500).json({success: false, msg: 'Erro interno no servidor'});
    }
});
// ==========================================
// ROTA: DAR BAIXA MANUAL NA FATURA E ENVIAR PDF (ADMIN)
// ==========================================
app.post('/api/invoices/:id/force-pay', (req, res) => {
    if(req.session.role !== 'admin') return res.status(403).json({success: false, message: 'Sem permissão'});

    const invoiceId = req.params.id;

    // Atualiza o status para 'approved' e limpa qualquer erro anterior
    const sql = "UPDATE invoices SET status = 'approved' WHERE id = ?";

    db.run(sql, [invoiceId], function(err) {
        if (err) {
            console.error("Erro ao forçar pagamento:", err);
            return res.json({ success: false, message: 'Erro ao salvar no banco.' });
        }

        // 👇 A MÁGICA DO RECIBO ENTRA AQUI!
        // Assim que você clica em aprovar, o servidor cria o PDF e o robô dispara!
        if (typeof enviarReciboPDF === 'function') {
            enviarReciboPDF(invoiceId);
        }

        res.json({ success: true, message: 'Fatura marcada como paga! A Ayla está enviando o recibo no Zap.' });
    });
});
// ==========================================
// ROTA PARA LISTAR AS FATURAS COM LOTE (AGORA VAI! 🚀)
// ==========================================
app.get('/api/invoices/list', (req, res) => {
    const sql = `
        SELECT
            invoices.id, invoices.client_id, invoices.box_id, invoices.amount, invoices.description, invoices.status, invoices.mp_payment_id, invoices.payment_link, invoices.nf_amount, invoices.freight_amount, invoices.receipt_url, invoices.created_at,
            users.name as client_name,
            boxes.box_code,
            -- 🚀 A MÁGICA: Ele puxa o texto do Lote que você salvou direto na Caixa, ou da Encomenda!
            COALESCE(boxes.lote, orders.lote, 'Sem Lote') as lote,
            CASE
                WHEN boxes.volumes > 1 THEN boxes.volumes
                WHEN orders.volumes > 1 THEN orders.volumes
                ELSE 1
            END as volumes
        FROM invoices
        LEFT JOIN users ON invoices.client_id = users.id
        LEFT JOIN boxes ON invoices.box_id = boxes.id
        LEFT JOIN orders ON boxes.order_id = orders.id
        ORDER BY invoices.id DESC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            console.error("Erro ao buscar faturas:", err.message);
            return res.status(500).json({ error: "Erro no banco de dados." });
        }
        res.json(rows);
    });
});
// ==================================================================
// SISTEMA DE PAGAMENTO ECOBANK (COMPROVATIVOS)
// ==================================================================

// 1. Atualiza a tabela de faturas para suportar a foto do comprovativo
// Ele tenta adicionar a coluna. Se já existir, ele ignora silenciosamente.
db.run("ALTER TABLE invoices ADD COLUMN receipt_url TEXT", (err) => { /* ignora erro se já existir */ });
db.run("CREATE INDEX IF NOT EXISTS idx_invoices_status_amount ON invoices(status, amount)");


// ==========================================
// RADAR DA CICÍ: FILA DE AVISOS
// ==========================================
// 1. Caixinha de avisos global
global.ciciAvisos = [];

// 2. Rota para a Ayla perguntar se tem novidade
app.get('/api/cici/avisos', (req, res) => {
    // Só o Admin (Mané) recebe esses avisos
    if (!req.session || !req.session.userId) return res.status(401).json([]);
    if (req.session.role !== 'admin') return res.status(403).json([]);

    const avisos = [...global.ciciAvisos];
    global.ciciAvisos = []; // A Ayla já leu, então esvaziamos a caixinha
    res.json(avisos);
});

// 3. Rota para o ADMIN aprovar o comprovante
app.post('/api/invoices/:id/approve-receipt', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Faça login para continuar.' });
    }
    // Segurança: Apenas administradores podem aprovar
    if (req.session.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Sem permissão.' });
    }

    const invoiceId = req.params.id;

    // Muda o status para 'approved' (Pago)
    db.run("UPDATE invoices SET status = 'approved' WHERE id = ?", [invoiceId], function(err) {
        if (err) return res.json({ success: false });

        // 🔥 A MÁGICA ACONTECE AQUI: Assim que aprovar no banco, dispara o envio do PDF no Zap!
        enviarReciboPDF(invoiceId);

        // Aqui o pagamento está aprovado! O sistema já vai ler como ✅ PAGO
        res.json({ success: true, message: 'Pagamento aprovado e recibo enviado para o Zap do cliente!' });
    });
});
// ==============================================================
// 🌟 ROTA INTELIGENTE: COMPROVANTE DIRETO DO BANCO + ANÁLISE IA DA CICÍ
// ==============================================================
app.post('/receber-comprovante', upload.single('comprovante_banco'), async (req, res) => {
    try {
        if (!req.file) {
            return res.redirect('/dashboard-client.html?erro_share=sem_arquivo');
        }

        const clientId = req.session.userId;
        if (!clientId) {
            return res.redirect('/index.html?erro=precisa_logar');
        }

        const nomeDaFoto = req.file.filename;
        const receiptPath = '/uploads/' + nomeDaFoto;
        const fullFilePath = req.file.path; // Caminho completo para a IA ler

        // 1. Procura faturas pendentes do cliente
        db.all("SELECT id, amount FROM invoices WHERE client_id = ? AND status = 'pending'", [clientId], async (err, faturas) => {
            if (err || faturas.length !== 1) {
                // Se der erro ou se ele tiver mais de 1 fatura, devolve pro painel pra ele escolher.
                return res.redirect(`/dashboard-client.html?shared_file=${nomeDaFoto}`);
            }

            // CENÁRIO A: Auto-Match! Cliente tem SÓ UMA fatura pendente
            const invoiceId = faturas[0].id;
            const expectedAmount = parseFloat(faturas[0].amount);

            // Vincula a foto na fatura certa e muda o status
            db.run("UPDATE invoices SET status = 'in_review', receipt_url = ? WHERE id = ?", [receiptPath, invoiceId], async (err) => {
                if (err) return res.redirect('/dashboard-client.html?erro_share=banco');

                // Busca o nome do cliente para a mensagem
                db.get("SELECT name FROM users WHERE id = ?", [clientId], async (err, row) => {
                    const clientName = row ? row.name : "um cliente";
                    let mensagemAyla = "";

                    // ==========================================
                    // 🤖 2. A CICÍ ENTRA EM AÇÃO PARA ANALISAR O COMPROVANTE DO APP DO BANCO
                    // ==========================================
                    try {
                        const arquivoPart = fileToGenerativePart(fullFilePath, req.file.mimetype);
                        const dataHoje = new Date().toLocaleDateString('pt-BR');

                        const prompt = `
                        Você é um auditor financeiro rigoroso. Analise este arquivo.
                        Hoje é dia ${dataHoje}. O valor exato cobrado é R$ ${expectedAmount}.

                        Responda APENAS em formato JSON:
                        {"eh_comprovante": true, "agendado": false, "valor_bate": true, "data_pagamento": "DD/MM/AAAA", "id_transacao": "codigo", "alerta_data": false, "motivo": "..."}

                        Regras:
                        1. "eh_comprovante": É um comprovante bancário real?
                        2. "agendado": É um agendamento futuro?
                        3. "valor_bate": O valor pago é EXATAMENTE R$ ${expectedAmount}?
                        4. "data_pagamento": Extraia a data do pagamento.
                        5. "id_transacao": Extraia o Código de Autenticação/Transação. Se não achar, escreva "Nao_Encontrado".
                        6. "alerta_data": Marque true SE a data for MAIS VELHA que 10 dias de hoje (${dataHoje}).
                        7. "motivo": Explique brevemente.
                        `;

                        const result = await model.generateContent([prompt, arquivoPart]);
                        const iaRespostaText = result.response.text().trim().replace(/```json/g, '').replace(/```/g, '');
                        const analise = JSON.parse(iaRespostaText);

                        // 🛡️ VERIFICAÇÃO ANTI-FRAUDE
                        let comprovanteReciclado = false;
                        let idFaturaAntiga = null;

                        if (analise.id_transacao && analise.id_transacao !== "Nao_Encontrado" && analise.id_transacao.length > 5) {
                            db.run("UPDATE invoices SET transaction_id = ? WHERE id = ?", [analise.id_transacao, invoiceId]);

                            const checkFraude = await new Promise((resolve, reject) => {
                                db.get("SELECT id FROM invoices WHERE transaction_id = ? AND id != ? AND status != 'canceled'", [analise.id_transacao, invoiceId], (err, row_fraude) => {
                                    resolve(row_fraude);
                                });
                            });

                            if (checkFraude) {
                                comprovanteReciclado = true;
                                idFaturaAntiga = checkFraude.id;
                            }
                        }

                        // 3. A CICÍ DECIDE O QUE FALAR PARA O MANÉ (Com o prefixo de Auto-Match)
                        const prefixo = `⚡ **Auto-Match (App do Banco)!** `;

                        if (comprovanteReciclado) {
                            mensagemAyla = `${prefixo} 🚨 **GOLPE DETECTADO!** Mané, o cliente **${clientName}** enviou direto do banco um comprovante para a Fatura #${invoiceId} que **JÁ FOI USADO** antes na Fatura #${idFaturaAntiga}! Não aprove! <br>💳 *ID Reciclado:* ${analise.id_transacao} <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#dc3545; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Ver Prova do Golpe</button>`;

                        } else if (!analise.eh_comprovante) {
                            mensagemAyla = `${prefixo} ❌ **ARQUIVO INVÁLIDO!** Mané, o cliente **${clientName}** compartilhou para a Fatura #${invoiceId}, mas a foto **não é um recibo bancário**. Motivo: ${analise.motivo}. <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#dc3545; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Ver Foto</button>`;

                        } else if (analise.agendado) {
                            mensagemAyla = `${prefixo} 🚨 **ALERTA!** Mané, o cliente **${clientName}** enviou para a Fatura #${invoiceId}, mas a IA detectou que é um **AGENDAMENTO**. Cuidado! <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#dc3545; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Ver Arquivo Suspeito</button>`;

                        } else if (!analise.valor_bate) {
                            mensagemAyla = `${prefixo} ⚠️ **VALOR INCORRETO!** Mané, o cliente **${clientName}** mandou o comprovante (Fatura #${invoiceId}), mas o **valor não bate** com os R$ ${expectedAmount}. Motivo: ${analise.motivo}. <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#f39c12; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Analisar Manualmente</button>`;

                        } else if (analise.alerta_data) {
                            mensagemAyla = `${prefixo} ⏳ **COMPROVANTE ANTIGO!** Mané, o cliente **${clientName}** mandou o valor certo na Fatura #${invoiceId}, mas a data é antiga (${analise.data_pagamento}). Verifique! <br>💳 *ID:* ${analise.id_transacao} <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#e67e22; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Analisar Manualmente</button>`;

                        } else {
                            mensagemAyla = `${prefixo} ✅ **TUDO CERTO!** Mané, analisei o comprovante de **${clientName}** (Fatura #${invoiceId}). O valor (R$ ${expectedAmount}) está correto e é novo (${analise.data_pagamento})! Nenhuma fraude. Posso dar baixa? <br>💳 *ID:* ${analise.id_transacao} <br><br> <button onclick="approveInvoice(${invoiceId})" style="background:#28a745; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer; font-weight:bold;">👍 Sim, Aprovar Agora</button> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#6c757d; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer; margin-left:5px;">Ver Arquivo</button>`;
                        }

                    } catch (iaErr) {
                        console.error("Erro na leitura da Ayla pelo PWA:", iaErr);
                        mensagemAyla = `⚡ **Auto-Match!** Mané, vinculei o comprovante do banco do cliente **${clientName}** à Fatura #${invoiceId}, mas a IA teve dificuldade em ler a foto. Analise manualmente. <br><br> <button onclick="viewReceipt(${invoiceId}, '${receiptPath}')" style="background:#17a2b8; color:white; border:none; padding:8px 15px; border-radius:5px; cursor:pointer;">Ver Comprovante</button>`;
                    }

                    // Envia a notificação da Ayla
                    if (!global.ciciAvisos) global.ciciAvisos = [];
                    global.ciciAvisos.push(mensagemAyla);

                    // ==========================================
                    // --- Manda a notificação no Zap do Admin/Bacar (Com Fila!) ---
                    // ==========================================
                    const msgAdmin = `🚀 *PAGAMENTO EXPRESSO*\n\nComprovante direto do banco vinculado à *Fatura #${invoiceId}* (${clientName}). A Ayla já analisou no painel!`;
                    enfileirarZapAdmin(msgAdmin);
                    // Redireciona o cliente para o painel com aviso de SUCESSO!
                    return res.redirect('/dashboard-client.html?sucesso_share=auto_match');
                });
            });
        });

    } catch (error) {
        console.error("Erro geral na rota receber-comprovante:", error);
        res.redirect('/dashboard-client.html?erro_share=falha');
    }
});

// ==============================================================
// 🌟 ROTA PARA VINCULAR A FOTO DO BANCO COM A FATURA DO CLIENTE
// ==============================================================
app.post('/api/invoices/:id/link-shared-receipt', express.json(), async (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Faça login para continuar.' });
    }
    const invoiceId = Number(req.params.id);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
        return res.status(400).json({ success: false, message: 'ID de fatura inválido.' });
    }
    const rawFilename = String(req.body?.filename || '').trim();
    const filename = path.basename(rawFilename);
    if (!filename || filename !== rawFilename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
        return res.status(400).json({ success: false, message: 'Nome da foto inválido.' });
    }
    const inv = await new Promise((resolve, reject) => {
        db.get("SELECT client_id, status FROM invoices WHERE id = ?", [invoiceId], (e, row) => e ? reject(e) : resolve(row));
    }).catch(() => null);
    if (!inv) return res.status(404).json({ success: false, message: 'Fatura não encontrada.' });
    if (!['admin', 'employee'].includes(req.session.role) && String(inv.client_id) !== String(req.session.userId)) {
        return res.status(403).json({ success: false, message: 'Acesso negado a esta fatura.' });
    }
    if (String(inv.status || '').toLowerCase() === 'approved') {
        return res.status(400).json({ success: false, message: 'Esta fatura já está paga.' });
    }

    const receiptPath = '/uploads/' + filename;
    const sql = "UPDATE invoices SET status = 'in_review', receipt_url = ? WHERE id = ? AND status != 'approved'";

    db.run(sql, [receiptPath, invoiceId], async function(err) {
        if (err) return res.json({ success: false, message: 'Erro ao salvar no banco.' });
        if (this.changes === 0) return res.status(409).json({ success: false, message: 'Fatura já aprovada.' });

        // --- Notificação no WhatsApp do Admin/Bacar ---
        const msgAdmin = `🔔 *NOVO PAGAMENTO (DIRETO DO BANCO)*\n\nUm cliente compartilhou o comprovante direto do banco para a *Fatura #${invoiceId}*.`;
        enfileirarZapAdmin(msgAdmin);

        // --- Notificação da Ayla ---
        db.get("SELECT users.name FROM invoices JOIN users ON invoices.client_id = users.id WHERE invoices.id = ?", [invoiceId], (err, row) => {
            const clientName = row ? row.name : "um cliente";
            const mensagemAyla = `Olá Mané! O cliente **${clientName}** acabou de enviar o comprovante direto do App do Banco. Fatura: ${invoiceId}.`;
            if (!global.ciciAvisos) global.ciciAvisos = [];
            global.ciciAvisos.push(mensagemAyla);
        });

        res.json({ success: true, message: 'Comprovante recebido com sucesso!' });
    });
});
// 3. Excluir Cobrança (Admin)
app.post('/api/invoices/delete', (req, res) => {
    if(req.session.role !== 'admin') return res.status(403).json({});
    db.run("DELETE FROM invoices WHERE id = ?", [req.body.id], (err) => res.json({success: !err}));
});

// 4. Verificar Status (Webhook Simulado)
// O botão "Verificar Pagamento" vai chamar isso para atualizar o status real
app.post('/api/invoices/check-status', async (req, res) => {
    const { mp_payment_id, invoice_id } = req.body;

    try {
        // Consulta o status atual no Mercado Pago
        const checkPayment = await new Payment(client).get({ id: mp_payment_id });
        const currentStatus = checkPayment.status; // 'approved', 'pending', etc.

        // Valida existência, dono e valor da fatura antes de atualizar
        db.get("SELECT status, amount, client_id FROM invoices WHERE id = ?", [invoice_id], (err, row) => {
            if (err || !row) {
                return res.status(404).json({ success: false, message: 'Fatura não encontrada.' });
            }
            if (!['admin', 'employee'].includes(req.session.role) && String(row.client_id) !== String(req.session.userId)) {
                return res.status(403).json({ success: false, message: 'Acesso negado a esta fatura.' });
            }
            const oldStatus = row.status;
            if (currentStatus === 'approved') {
                const paidCents = Math.round(Number(checkPayment.transaction_amount || 0) * 100);
                const expectedCents = Math.round(Number(row.amount || 0) * 100);
                if (!Number.isFinite(paidCents) || !Number.isFinite(expectedCents) || expectedCents <= 0 || paidCents < expectedCents) {
                    console.warn(`⚠️ Valor pago (${paidCents}c) menor que fatura #${invoice_id} (${expectedCents}c).`);
                    return res.status(400).json({ success: false, message: 'Valor do pagamento não corresponde ao valor da fatura.' });
                }
            }

            // Atualiza no banco
            db.run("UPDATE invoices SET status = ? WHERE id = ?", [currentStatus, invoice_id], (updateErr) => {

                // 👇 A MÁGICA: SÓ MANDA O RECIBO SE MUDOU PARA APROVADO AGORA 👇
                if (currentStatus === 'approved' && oldStatus !== 'approved') {
                    // Espera 2 segundinhos para o banco processar a atualização e dispara o PDF!
                    setTimeout(() => {
                        console.log(`🚀 Pagamento aprovado! Gerando recibo automático para a fatura ${invoice_id}`);
                        enviarReciboPDF(invoice_id);
                    }, 2000);
                }
                // 👆 -------------------------------------------------------- 👆

                res.json({ success: true, status: currentStatus });
            });
        });

    } catch (error) {
        res.json({ success: false });
    }
});
// --- ROTA: PEGAR FATURAS DO CLIENTE LOGADO (BLINDADA) ---
app.get('/api/invoices/my_invoices', (req, res) => {
    // 🛡️ Procura o ID nos dois lugares possíveis para não falhar
    const clientId = req.session.userId || (req.session.user ? req.session.user.id : null);

    if (!clientId) {
        return res.status(401).json({ msg: 'Usuário não autenticado' });
    }

    const sql = `
        SELECT i.id, i.amount, i.status, i.payment_link, b.box_code
        FROM invoices i
        LEFT JOIN boxes b ON i.box_id = b.id
        WHERE i.client_id = ?
        ORDER BY i.id DESC
    `;

    db.all(sql, [clientId], (err, rows) => {
        if (err) {
            console.error("Erro ao buscar faturas:", err);
            return res.status(500).json({ err: err.message });
        }
        res.json(rows);
    });
});
// ==============================================================
// 🧠 MEMÓRIA DE CURTO PRAZO DA CICÍ (Fica fora da rota, lá no topo do código)
// ==============================================================
const pagamentosRecentes = new Set();

// ==============================================================
// 📱 🤖 AYLA: OUVINTE DE NOTIFICAÇÕES DO CELULAR E TABLET (MERCADO PAGO via MACRODROID)
// ==============================================================
app.post('/api/cici-macrodroid', express.json(), (req, res) => {
    // 🛡️ Senha secreta para ninguém na internet forjar um pagamento falso
    const tokenSecreto = (process.env.ZAP_SECRET || '').trim();

    console.log("📥 MacroDroid recebido (tamanho texto:", String(req.body?.texto || '').length, "chars)");

    if (!tokenSecreto || !req.body || req.body.token !== tokenSecreto) {
        console.log('Acesso negado na rota /api/cici-macrodroid (token invalido ou ausente).');
        return res.status(403).json({ erro: 'Token inválido' });
    }

    const textoNotificacao = String(req.body.texto || "");
    console.log(`📱 Ayla leu a notificação: "${textoNotificacao}"`);

    const textoLower = textoNotificacao.toLowerCase();
    const ehEntrada = /(voc[eê]\s+recebeu|pix\s+recebido|transfer[eê]ncia\s+recebida|pagamento\s+recebido|valor\s+recebido|recebeu\s+(um\s+)?(pix|pagamento|transfer[eê]ncia|r\$))/.test(textoLower);
    const ehSaidaOuPromo = /(voc[eê]\s+(enviou|pagou|transferiu)|compra\s+(aprovada|no\s+cart[aã]o|realizada)|fatura\s+do\s+cart[aã]o|cashback|empr[eé]stimo|desconto|promo[cç][aã]o|aproveite|saque|estorno|rendimento|pix\s+agendado)/.test(textoLower);
    if (!ehEntrada || ehSaidaOuPromo) {
        console.log("⏭️ Ayla ignorou notificação (não é recebimento Pix).");
        return res.json({ success: true, message: 'Notificação ignorada (não é recebimento)' });
    }

    const matchValor = textoNotificacao.match(/R\$\s?([\d\.,]+)/);

    if (matchValor) {
        let valorLimpo = matchValor[1].replace(/[.,]+$/, '').replace(/\.(?=\d{3})/g, '').replace(',', '.');
        const valorRecebido = parseFloat(valorLimpo);
        const valorCentavos = Math.round(valorRecebido * 100);
        if (!Number.isFinite(valorCentavos) || valorCentavos <= 0) {
            return res.json({ success: true, message: 'Valor inválido na notificação' });
        }

        // 🛑 ESCUDO ANTI-GRITO DUPLO (em centavos inteiros)
        const chavePix = `mp_${valorCentavos}`;
        if (pagamentosRecentes.has(chavePix)) {
            console.log(`🔄 Pix de R$ ${valorRecebido} ignorado. O outro aparelho já avisou agorinha!`);
            return res.json({ success: true, message: 'Já processado pelo outro aparelho' });
        }

        pagamentosRecentes.add(chavePix);
        setTimeout(() => { pagamentosRecentes.delete(chavePix); }, 120000);

        console.log(`💰 Valor lido do Mercado Pago: R$ ${valorRecebido}`);

        db.all("SELECT id, client_id, amount FROM invoices WHERE status = 'pending'", [], async (err, todasFaturas) => {
            if (err) {
                pagamentosRecentes.delete(chavePix);
                return res.status(500).json({ erro: 'Erro no banco de dados' });
            }

            // 🛡️ A MÁGICA DO VALOR EXATO (Mercado Pago)
            const faturas = todasFaturas.filter(f => {
                let valorBancoStr = String(f.amount).replace(/[^\d.,]/g, '');
                let valorBanco = 0;

                if (valorBancoStr.includes(',')) {
                    valorBanco = parseFloat(valorBancoStr.replace(/\./g, '').replace(',', '.'));
                } else {
                    valorBanco = parseFloat(valorBancoStr);
                }

                // 🎯 EXIGE VALOR EXATO! Sem margem de erro.
                return valorBanco === valorRecebido;
            });

            // CENÁRIO A: Uma fatura exata -> Baixa automática + Recibo PDF + Aviso ao Bacar
            if (faturas.length === 1) {
                const invoiceId = faturas[0].id;
                const clientId = faturas[0].client_id;

                db.run("UPDATE invoices SET status = 'approved' WHERE id = ?", [invoiceId], async (updateErr) => {
                    if (updateErr) {
                        console.error('Erro ao aprovar fatura pelo celular:', updateErr);
                        return res.status(500).json({ success: false, erro: 'Erro ao aprovar fatura' });
                    }
                    enviarReciboPDF(invoiceId);
                    db.get("SELECT name FROM users WHERE id = ?", [clientId], (_userErr, row) => {
                        const clientName = row ? row.name : "um cliente";
                        const msgZap = `📱 *PAGAMENTO AUTO-APROVADO (AYLA)*\n\nBacar, caiu uma transferência de *R$ ${valorRecebido}* e a Ayla já deu baixa automática na *Fatura #${invoiceId}* de *${clientName}*! ✅`;
                        enfileirarZapAdmin(msgZap);
                        return res.json({ success: true, status: 'approved', invoice_id: invoiceId });
                    });
                });
            }
            // CENÁRIO B: Fatura duplicada/parecida ou sem valor exato -> Pede baixa manual ao Bacar
            else {
                pagamentosRecentes.delete(chavePix);
                const msgZap = faturas.length > 1
                    ? `📱 *AYLA PEDE BAIXA MANUAL (FATURAS PARECIDAS)*\n\nBacar, entrou um pagamento de *R$ ${valorRecebido}*, mas existem *${faturas.length} faturas pendentes* com esse mesmo valor. Por segurança, não dei baixa automática. Confira e aprove manualmente no painel!`
                    : `📱 *AYLA PEDE CONFERÊNCIA MANUAL*\n\nBacar, foi lida uma notificação de *R$ ${valorRecebido}*, mas não encontrei nenhuma fatura pendente com esse valor exato no banco. Verifique e dê baixa manual se corresponder a algum cliente!`;

                enfileirarZapAdmin(msgZap);
                return res.json({ success: true, status: 'manual_review', matches: faturas.length });
            }
        });
    } else {
        res.json({ success: true, message: 'Nenhum valor encontrado na notificação' });
    }
});

// ==============================================================
// 🏦 🤖 AYLA: MONITORAMENTO DE E-MAIL DO NUBANK (AUTO-APROVAÇÃO)
// ==============================================================
const { ImapFlow } = require('imapflow');
const simpleParser = require('mailparser').simpleParser;

const EMAIL_USER = (process.env.EMAIL_USER || '');
const EMAIL_PASS = (process.env.EMAIL_PASS || '');


// Tiramos o "const" daqui para a Ayla poder reescrever o robô toda vez
let clientImap;

const startEmailMonitor = async () => {
    if (!EMAIL_USER || !EMAIL_PASS || EMAIL_PASS.includes('COLE_AQUI')) {
        console.log('ℹ️ Monitor IMAP aguardando EMAIL_PASS no .env.');
        return;
    }
    try {
        // 1. FABRICA UM ROBÔ NOVO ZERADO TODA VEZ QUE TENTAR CONECTAR
        clientImap = new ImapFlow({
            host: 'imap.gmail.com',
            port: 993,
            secure: true,
            auth: {
                user: EMAIL_USER,
                pass: EMAIL_PASS
            },
            logger: false
        });

        // 2. COLOCA OS AIRBAGS NO ROBÔ NOVO
        clientImap.on('error', err => {
            console.log("⚠️ Ayla: A conexão com o Gmail oscilou (Timeout). O servidor está protegido!");
        });

        clientImap.on('close', () => {
            console.log("🔄 Ayla: A conexão com o Gmail fechou. Fabricando um novo robô leitor em 15 segundos...");
            setTimeout(() => {
                startEmailMonitor(); // Chama a função do zero de novo!
            }, 15000);
        });

        // 3. LIGA O ROBÔ
        await clientImap.connect();
        console.log('💎 Ayla: Conectada ao Gmail com sucesso. Vigiando notificações do Banco Cora, Mercado Pago e Europa (SEPA/Wise)...');

        let lock = await clientImap.getMailboxLock('INBOX');
        try {
            clientImap.on('exists', async (data) => {
                console.log(`📥 Novo e-mail recebido! Total na caixa: ${data.count}`);

                let message = await clientImap.fetchOne('*', { source: true });
                if (!message) return;

                let parsed = await simpleParser(message.source);
                const remetente = parsed.from.value[0].address;
                const assunto = parsed.subject;
                const corpo = parsed.text || parsed.html || '';

                const remLower = String(remetente || '').toLowerCase();
                const assLower = String(assunto || '').toLowerCase();
                const corpoTxt = String(parsed.text || parsed.html || '');
                const corpoLower = corpoTxt.toLowerCase();

                let bancoDetectado = null;
                if (remLower.includes('cora.com.br') || corpoLower.includes('banco cora') || corpoLower.includes('cora scfi') || corpoLower.includes('agencia ibi brazil')) {
                    bancoDetectado = 'Banco Cora';
                } else if (remLower.includes('mercadopago') || corpoLower.includes('mercado pago')) {
                    bancoDetectado = 'Mercado Pago';
                } else if (remLower.includes('wise.com') || remLower.includes('transferwise') || corpoLower.includes('sepa') || corpoLower.includes('be10 9671 7344 9504')) {
                    bancoDetectado = 'Europa (SEPA/Wise)';
                }

                const ehCredito = /(pix|transfer[êe]ncia|receb|pagamento|dep[óo]sito|enviou|creditad|received|sent you)/i.test(assLower + ' ' + corpoLower);

                if (bancoDetectado && ehCredito) {
                    console.log(`👀 Ayla: Notificação bancária detectada (${bancoDetectado})! Analisando...`);

                    let valorRecebidoBRL = null;
                    let infoMoedaOriginal = '';

                    const matchBRL = corpoTxt.match(/R\$\s?(\d{1,3}(?:\.\d{3})*,\d{2})/);
                    const matchEUR = corpoTxt.match(/(?:€|EUR)\s?(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})/i);

                    if (matchBRL) {
                        valorRecebidoBRL = parseFloat(matchBRL[1].replace(/\./g, '').replace(',', '.'));
                        infoMoedaOriginal = `R$ ${valorRecebidoBRL.toFixed(2)}`;
                    } else if (matchEUR) {
                        const rawEur = matchEUR[1].includes(',')
                            ? parseFloat(matchEUR[1].replace(/\./g, '').replace(',', '.'))
                            : parseFloat(matchEUR[1]);
                        const eurRateRow = await new Promise(r => db.get("SELECT value FROM company_settings WHERE key = 'rate_eur_brl'", [], (_e, row) => r(row)));
                        const eurRate = eurRateRow && parseFloat(eurRateRow.value) > 0 ? parseFloat(eurRateRow.value) : 6.15;
                        valorRecebidoBRL = Math.round(rawEur * eurRate * 100) / 100;
                        infoMoedaOriginal = `€ ${rawEur.toFixed(2)} (≈ R$ ${valorRecebidoBRL.toFixed(2)})`;
                    }

                    if (valorRecebidoBRL && valorRecebidoBRL > 0) {
                        console.log(`💰 Valor identificado (${bancoDetectado}): ${infoMoedaOriginal}`);

                        db.all("SELECT id, client_id, amount FROM invoices WHERE status = 'pending'", [], async (err, todasFaturas) => {
                            if (err) return console.error('Erro ao buscar faturas por valor:', err);

                            const faturas = todasFaturas.filter(f => {
                                let valorBancoStr = String(f.amount).replace(/[^\d.,]/g, '');
                                let valorBanco = valorBancoStr.includes(',')
                                    ? parseFloat(valorBancoStr.replace(/\./g, '').replace(',', '.'))
                                    : parseFloat(valorBancoStr);
                                return Math.abs(valorBanco - valorRecebidoBRL) <= 0.05;
                            });

                            if (faturas.length === 1) {
                                const fatura = faturas[0];
                                const invoiceId = fatura.id;
                                const clientId = fatura.client_id;

                                db.run("UPDATE invoices SET status = 'approved' WHERE id = ?", [invoiceId], (updErr) => {
                                    if (updErr) return;
                                    if (typeof enviarReciboPDF === 'function') enviarReciboPDF(invoiceId);
                                    db.get("SELECT name FROM users WHERE id = ?", [clientId], (_userErr, row) => {
                                        const clientName = row ? row.name : "um cliente";
                                        const msgZap = `🤖 *AYLA APROVOU SOZINHA! (${bancoDetectado})*\n\nBacar, caiu um pagamento de *${infoMoedaOriginal}* via *${bancoDetectado}*. Como achei a fatura com o valor exato, dei baixa na *Fatura #${invoiceId}* do cliente *${clientName}*! ✅`;
                                        enfileirarZapAdmin(msgZap);
                                        console.log(`✅ Ayla aprovou a Fatura #${invoiceId} via e-mail (${bancoDetectado})!`);
                                    });
                                });
                            } else {
                                const msgErro = faturas.length > 1
                                    ? `🤖 *AYLA PEDE BAIXA MANUAL (${bancoDetectado})!*\n\nBacar, entrou *${infoMoedaOriginal}* via *${bancoDetectado}*, mas existem ${faturas.length} clientes com esse valor pendente. Confira e aprove no painel.`
                                    : `🤖 *PAGAMENTO RECEBIDO (${bancoDetectado})!*\n\nBacar, entrou *${infoMoedaOriginal}* via *${bancoDetectado}*, mas não encontrei fatura pendente com esse valor exato. Verifique no painel!`;
                                enfileirarZapAdmin(msgErro);
                            }
                        });
                    }
                }
            });
        } finally {
            // Em caso de erro muito bizarro, ele tenta soltar o "lock" da pasta
            if (lock) lock.release();
        }
    } catch (err) {
        console.error('Erro na conexão do IMAP da Ayla:', err.message);
    }
};

// Dá o primeiro "Start" no monitor de e-mails
startEmailMonitor();
// --- ROTA: RECUPERAR SENHA (CORRIGIDA) ---
app.post('/api/recover-password', (req, res) => {
    // Pegamos apenas o email. Não importa a 'role' que veio do front,
    // nós vamos forçar a busca apenas por CLIENTES no banco de dados.
    const { email } = req.body;

    if (!email) return res.json({ success: false, msg: "E-mail é obrigatório." });
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
        return res.json({ success: false, msg: "Recuperação por e-mail indisponível no momento. Solicite uma nova senha ao suporte." });
    }

    // --- REMOVI O BLOCO "IF" QUE BLOQUEAVA ADMIN/EMPLOYEE AQUI ---
    // Motivo: A consulta SQL abaixo já filtra "AND role = 'client'".
    // Se um Admin tentar, o banco simplesmente não vai achar nada e retornará "Cliente não encontrado",
    // o que é mais seguro e evita o erro de usabilidade.

    // 2. Busca APENAS se for role='client'
    const sqlFind = `SELECT * FROM users WHERE (email = ? OR phone = ?) AND role = 'client'`;

    db.get(sqlFind, [email, email], (err, user) => {
        if (err || !user) {
            // Se for um Admin tentando, vai cair aqui (User not found), o que é perfeito.
            return res.json({ success: false, msg: "Cliente não encontrado com este e-mail." });
        }

        // 3. Gera nova senha e envia
        const newPassword = Math.random().toString(36).slice(-6).toUpperCase();
        const newHash = bcrypt.hashSync(newPassword, 10);

        db.run("UPDATE users SET password = ? WHERE id = ?", [newHash, user.id], (errUpdate) => {
            if (errUpdate) {
                return res.status(500).json({ success: false, msg: "Erro ao atualizar senha." });
            }

            const mailOptions = {
                from: `"Mané Cargo" <${process.env.EMAIL_USER}>`,
                to: user.email,
                subject: 'Sua Nova Senha - Mané Cargo',
                html: `
                    <div style="font-family: sans-serif; padding: 20px; color: #333;">
                        <h2>Olá, ${user.name}</h2>
                        <p>Recebemos seu pedido de recuperação de senha.</p>
                        <p>Sua nova senha temporária é:</p>
                        <h1 style="background: #f4f4f4; padding: 10px; display: inline-block; letter-spacing: 5px;">${newPassword}</h1>
                        <p>Acesse sua conta e altere para uma senha de sua preferência.</p>
                    </div>
                `
            };

            transporter.sendMail(mailOptions, (error, info) => {
                if (error) {
                    console.error("Erro email:", error);
                    return res.json({ success: false, msg: "Erro técnico ao enviar e-mail. A senha foi alterada, contate o suporte." });
                }
                res.json({ success: true, msg: "Verifique seu e-mail (e a caixa de SPAM) para pegar a nova senha." });
            });
        });
    });
});
// --- ROTA: ADMIN REDEFINIR SENHA DE CLIENTE ---
app.post('/api/admin-reset-password', (req, res) => {
    // Verificação de Segurança Opcional: Aqui você pode verificar se req.session.user.role === 'admin' ou 'employee'

    const { userId, newPassword } = req.body;

    if (!userId || !newPassword) {
        return res.json({ success: false, msg: "Dados incompletos." });
    }

    if (newPassword.length < 6) {
        return res.json({ success: false, msg: "A senha deve ter pelo menos 6 caracteres." });
    }

    // Criptografa a nova senha digitada pelo admin
    const newHash = bcrypt.hashSync(newPassword, 10);

    // Atualiza apenas a senha do usuário especificado
    db.run("UPDATE users SET password = ? WHERE id = ? AND role = 'client'", [newHash, userId], function(err) {
        if (err) {
            console.error("Erro ao redefinir senha:", err);
            return res.status(500).json({ success: false, msg: "Erro no banco de dados." });
        }

        if (this.changes === 0) {
            return res.json({ success: false, msg: "Cliente não encontrado ou não autorizado." });
        }

        res.json({ success: true, msg: "Senha atualizada com sucesso." });
    });
});
// --- ROTA: HISTÓRICO DE ENVIOS ---
app.get('/api/history', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, error: 'Faça login para continuar.' });
    }
    // Base da Query: Pega dados da encomenda e o nome do dono
    let sql = `SELECT orders.*, users.name as client_name
               FROM orders
               JOIN users ON orders.client_id = users.id`;

    let params = [];

    // Se for CLIENTE, filtra para ver só os dele
    if (!['admin', 'employee'].includes(req.session.role)) {
        sql += " WHERE orders.client_id = ?";
        params.push(req.session.userId);
    }
    // Se for Admin/Employee, não tem WHERE, vê tudo.

    // Ordena do mais recente para o mais antigo
    sql += " ORDER BY orders.created_at DESC";

    db.all(sql, params, (err, rows) => {
        if (err) {
            console.error(err);
            return res.json([]);
        }
        res.json(rows);
    });
});
// =======================================================
// ROTA DE IMPRESSÃO INTELIGENTE (RECIBO COMPLETO)
// =======================================================
app.get('/api/print-receipt/:boxId', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const boxId = Number(req.params.boxId);
    if (!Number.isInteger(boxId) || boxId <= 0) {
        return res.status(400).json({ success: false, msg: 'Box inválido.' });
    }

    // 1. Pega a Box selecionada
    db.get("SELECT * FROM boxes WHERE id = ?", [boxId], (err, currentBox) => {
        if (err || !currentBox) {
            return res.status(404).json({ success: false, msg: "Box não encontrado." });
        }
        if (!['admin', 'employee'].includes(req.session.role) && String(currentBox.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ success: false, msg: "Acesso negado a este recibo." });
        }

        // 2. Busca dados da Encomenda vinculada e do Cliente
        // Se a box não tiver encomenda (order_id null), busca só o cliente
        let sqlData = "";
        let params = [];

        if (currentBox.order_id) {
            // Tem encomenda: Traz dados da Ordem + Cliente
            sqlData = `
                SELECT orders.code as order_code, orders.status as order_status, orders.created_at as order_date,
                       users.name as client_name, users.phone, users.document, users.email, users.country
                FROM orders
                JOIN users ON orders.client_id = users.id
                WHERE orders.id = ?
            `;
            params = [currentBox.order_id];
        } else {
            // Box Avulsa: Traz só dados do Cliente
            sqlData = `SELECT name as client_name, phone, document, email, country FROM users WHERE id = ?`;
            params = [currentBox.client_id];
        }

        db.get(sqlData, params, (err, dataInfo) => {
            if (err) return res.json({ success: false, msg: "Erro ao buscar dados." });

            // 3. Busca TODAS as boxes que pertencem à mesma encomenda (para listar tudo junto no recibo)
            // Se for box avulsa, traz só ela mesma.
            let sqlAllBoxes = "";
            let paramsBoxes = [];

            if (currentBox.order_id) {
                sqlAllBoxes = "SELECT * FROM boxes WHERE order_id = ?";
                paramsBoxes = [currentBox.order_id];
            } else {
                sqlAllBoxes = "SELECT * FROM boxes WHERE id = ?";
                paramsBoxes = [boxId];
            }

            db.all(sqlAllBoxes, paramsBoxes, (err, allBoxes) => {
                // Retorna o pacote completo para o Javascript montar o PDF
                res.json({
                    success: true,
                    info: dataInfo || {}, // Dados do Cliente/Ordem
                    boxes: allBoxes,       // Lista de Caixas
                    currentBox: currentBox // A caixa que foi clicada
                });
            });
        });
    });
});
// ==========================================
// ROTA DASHBOARD BI (ESTATÍSTICAS)
// ==========================================
// --- ROTA: DADOS DO DASHBOARD (GRÁFICOS REAIS E SEM LIXO) ---
app.get('/api/dashboard-stats', (req, res) => {

    // 1. Totais Gerais (Cards do Topo) - Agora ignorando os deletados!
    const sqlTotals = `
        SELECT
            (SELECT SUM(price) FROM orders WHERE deleted = 0 OR deleted IS NULL) as revenue,
            (SELECT SUM(weight) FROM orders WHERE deleted = 0 OR deleted IS NULL) as weight,
            (SELECT COUNT(*) FROM orders WHERE deleted = 0 OR deleted IS NULL) as totalOrders,
            (SELECT COUNT(*) FROM users WHERE role = 'client') as totalClients
    `;

    // 2. Distribuição de Status (Gráfico de Rosca) - Sem lixo!
    const sqlStatus = `
        SELECT status, COUNT(*) as count
        FROM orders
        WHERE deleted = 0 OR deleted IS NULL
        GROUP BY status
    `;

    // 3. Faturamento Mensal - Últimos 6 Meses (Gráfico de Barras) - Só lucro real!
    const sqlMonthly = `
        SELECT strftime('%m/%Y', created_at) as month, SUM(price) as total
        FROM orders
        WHERE created_at >= date('now', '-6 months') AND (deleted = 0 OR deleted IS NULL)
        GROUP BY month
        ORDER BY created_at ASC
    `;

    db.get(sqlTotals, [], (err, totals) => {
        if (err) return res.json({ success: false });

        db.all(sqlStatus, [], (err, statusRows) => {

            db.all(sqlMonthly, [], (err, monthlyRows) => {

                // Prepara os meses e envia os dados limpos
                res.json({
                    success: true,
                    data: {
                        revenue: totals.revenue || 0,
                        weight: totals.weight || 0,
                        totalOrders: totals.totalOrders || 0,
                        totalClients: totals.totalClients || 0,
                        statusDistribution: statusRows || [],
                        revenueHistory: monthlyRows || []
                    }
                });
            });
        });
    });
});
// ==========================================
// ROTA DO RECIBO PRO (COM STATUS DE PAGAMENTO E NOTA FISCAL)
// ==========================================
app.get('/api/receipt-data/:boxId', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const boxId = Number(req.params.boxId);
    if (!Number.isInteger(boxId) || boxId <= 0) {
        return res.status(400).json({ success: false, msg: 'Box inválido.' });
    }

    const sqlBox = `
        SELECT
            boxes.id, boxes.client_id, boxes.box_code, boxes.amount, boxes.products, boxes.created_at,
            boxes.receiver_name, boxes.receiver_doc,
            CASE
                WHEN boxes.volumes > 1 THEN boxes.volumes
                WHEN orders.volumes > 1 THEN orders.volumes
                ELSE 1
            END as volumes,
            orders.weight as weight,
            orders.code as order_code,
            orders.destino as destino,
            boxes.lote as lote,
            users.name as client_name, users.phone, users.document, users.country, users.email,
            invoices.status as payment_status,
            invoices.nf_amount,
            invoices.freight_amount
        FROM boxes
        LEFT JOIN users ON boxes.client_id = users.id
        LEFT JOIN orders ON boxes.order_id = orders.id
        LEFT JOIN invoices ON boxes.id = invoices.box_id
        WHERE boxes.id = ?
    `;

    db.get(sqlBox, [boxId], (err, box) => {
        if (err) return res.status(500).json({ success: false, msg: 'Erro no banco.' });
        if (!box) return res.status(404).json({ success: false, msg: 'Box não encontrada.' });
        if (!['admin', 'employee'].includes(req.session.role) && String(box.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ success: false, msg: 'Acesso negado a este recibo.' });
        }

        db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (err2, setting) => {
            let pricePerKg = setting ? parseFloat(setting.value) : 0;
            let currentAmount = parseFloat(box.amount) || 0;
            let weight = parseFloat(box.weight) || 0;

            if (currentAmount === 0 && weight > 0 && pricePerKg > 0) {
                currentAmount = weight * pricePerKg;
            }

            box.amount = currentAmount.toFixed(2);
            box.weight = weight.toFixed(2);
            box.nf_amount = parseFloat(box.nf_amount || 0).toFixed(2);
            box.freight_amount = parseFloat(box.freight_amount || currentAmount).toFixed(2);
            box.volumes = box.volumes || 1;
            box.is_paid = (box.payment_status === 'approved' || box.payment_status === 'paid');

            res.json({ success: true, data: box });
        });
    });
});
// ==========================================
// ROTA NOVA: CLIENTE INFORMA QUEM VAI RECEBER
// ==========================================
app.post('/api/boxes/set-receiver', (req, res) => {
    if(!req.session.userId) return res.status(401).json({success: false, msg: 'Não logado'});

    const { box_id, receiver_name, receiver_doc } = req.body;

    const isStaff = ['admin', 'employee'].includes(req.session.role);
    const sql = isStaff
        ? `UPDATE boxes SET receiver_name = ?, receiver_doc = ? WHERE id = ?`
        : `UPDATE boxes SET receiver_name = ?, receiver_doc = ? WHERE id = ? AND client_id = ?`;
    const params = isStaff
        ? [receiver_name, receiver_doc, box_id]
        : [receiver_name, receiver_doc, box_id, req.session.userId];

    db.run(sql, params, function(err) {
        if (err) return res.json({ success: false, msg: 'Erro ao salvar' });
        if (this.changes === 0) return res.status(403).json({ success: false, msg: 'Caixa não encontrada ou sem permissão.' });
        res.json({ success: true });
    });
});
// ==========================================
// 🗑️ ROTA: APAGAR FATURAS EM MASSA
// ==========================================
app.post('/api/invoices/bulk-delete', (req, res) => {
    if (!req.session || req.session.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Acesso negado. Apenas administradores.' });
    }

    const { ids } = req.body;
    if (!ids || ids.length === 0) return res.json({ success: true });

    let concluidos = 0;
    let houveErro = false;

    ids.forEach(id => {
        db.run(`DELETE FROM invoices WHERE id = ?`, [id], (err) => {
            if (err) {
                console.error(`Erro ao apagar fatura ${id}:`, err);
                houveErro = true;
            }

            concluidos++;
            if (concluidos === ids.length) {
                if (houveErro) {
                    res.json({ success: false, message: 'Erro ao apagar algumas faturas.' });
                } else {
                    res.json({ success: true });
                }
            }
        });
    });
});
// ==========================================
// 🗑️ ROTA: APAGAR ENCOMENDAS EM MASSA
// ==========================================
app.post('/api/orders/bulk-delete', (req, res) => {
    if (!req.session || !req.session.userId || !['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    const ids = (req.body.ids || []).map(x => Number(x)).filter(n => Number.isFinite(n) && n > 0);
    if (ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Nenhuma encomenda selecionada.' });
    }

    const placeholders = ids.map(() => '?').join(',');
    db.serialize(() => {
        // Desvincula caixas associadas para evitar bloqueio de chave estrangeira e liberar o codigo
        db.run(`UPDATE boxes SET order_id = NULL WHERE order_id IN (${placeholders})`, ids);
        db.run(`DELETE FROM orders WHERE id IN (${placeholders})`, ids, function(err) {
            if (err) {
                console.error('Erro ao apagar encomendas em massa:', err);
                return res.status(500).json({ success: false, message: 'Erro ao apagar encomendas.' });
            }
            if (typeof logSystemAction === 'function') {
                logSystemAction(req, 'Exclusão em Massa', `🗑️ Apagou ${this.changes} encomenda(s) definitivamente (IDs: ${ids.join(', ')})`);
            }
            res.json({ success: true, deleted: this.changes });
        });
    });
});
// ==========================================
// SISTEMA DE BACKUP AUTOMÁTICO
// ==========================================

// Função que executa a cópia do arquivo
function performBackup() {
    const backupDir = backupsPath;
    const dbFile = dbPath;

    // 1. Cria a pasta 'backups' se não existir
    if (!fs.existsSync(backupDir)){
        fs.mkdirSync(backupDir);
    }

    // 2. Gera nome do arquivo com Data e Hora (ex: backup-2023-10-25-1430.db)
    const date = new Date();
    const timestamp = date.toISOString().replace(/[:.]/g, '-').slice(0, 16); // Formata data
    const destFile = path.join(backupDir, `backup-${timestamp}.db`);

    // 3. Copia o arquivo
    fs.copyFile(dbFile, destFile, (err) => {
        if (err) {
            console.error('❌ Erro no Backup:', err);
        } else {
            console.log(`✅ Backup realizado com sucesso: ${destFile}`);

            // (Opcional) Limpeza: Mantém apenas os últimos 7 backups para não encher o disco
            fs.readdir(backupDir, (err, files) => {
                if (files.length > 30) {
                    // Lógica simples para remover os mais antigos se tiver muitos
                    const oldFile = path.join(backupDir, files[0]);
                    fs.unlink(oldFile, () => console.log("Backup antigo removido."));
                }
            });
        }
    });
}

// AGENDAMENTO: Roda todo dia à 00:00 (Meia-noite)
cron.schedule('0 0 * * *', () => {
    console.log('⏳ Iniciando backup automático...');
    performBackup();
});

// ROTA MANUAL: Para chamar via botão no Painel
app.get('/api/admin/force-backup', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    try {
        performBackup();
        res.json({ success: true, msg: "Backup realizado e salvo na pasta /backups!" });
    } catch (e) {
        res.json({ success: false, msg: "Erro ao fazer backup." });
    }
});
// ==========================================
// LOGÍSTICA DE EMBARQUES (MANIFESTO)
// ==========================================

// 1. Criar Novo Embarque
app.post('/api/shipments/create', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
    const { code, type, departure_date } = req.body;

    db.run("INSERT INTO shipments (code, type, status, departure_date) VALUES (?, ?, 'Aberto', ?)",
        [code, type, departure_date],
        (err) => res.json({ success: !err })
    );
});

// 2. Listar Embarques
app.get('/api/shipments/list', (req, res) => {
    // Traz o embarque e CONTA quantas caixas tem dentro
    const sql = `SELECT s.*, COUNT(b.id) as box_count
                 FROM shipments s
                 LEFT JOIN boxes b ON b.shipment_id = s.id
                 GROUP BY s.id ORDER BY s.id DESC`;
    db.all(sql, (err, rows) => res.json(rows || []));
});

// 3. Listar Caixas "Órfãs" (Sem embarque)
app.get('/api/shipments/pending-boxes', (req, res) => {
    // Só mostra caixas que NÃO têm shipment_id
    const sql = `SELECT b.id, b.box_code, u.name as client_name
                 FROM boxes b
                 JOIN users u ON b.client_id = u.id
                 WHERE b.shipment_id IS NULL OR b.shipment_id = 0`;
    db.all(sql, (err, rows) => res.json(rows || []));
});

// 4. Adicionar Caixa ao Embarque
app.post('/api/shipments/add-box', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
    const { shipment_id, box_id } = req.body;

    db.run("UPDATE boxes SET shipment_id = ? WHERE id = ?", [shipment_id, box_id], (err) => {
        res.json({ success: !err });
    });
});

// 5. Dados para o Manifesto (Impressão)
app.get('/api/shipments/manifest/:id', (req, res) => {
    const shipId = req.params.id;

    // Dados do Embarque
    db.get("SELECT * FROM shipments WHERE id = ?", [shipId], (err, shipment) => {
        if(!shipment) return res.json({ success: false });

        // Itens do Embarque (Caixas + Clientes + Encomendas)
        const sqlItems = `
            SELECT b.box_code, b.products, u.name as client_name, u.document, u.country, o.weight
            FROM boxes b
            JOIN users u ON b.client_id = u.id
            LEFT JOIN orders o ON b.order_id = o.id
            WHERE b.shipment_id = ?
        `;

        db.all(sqlItems, [shipId], (err, items) => {
            res.json({ success: true, shipment, items });
        });
    });
});
// --- ROTA: Pegar UMA encomenda pelo ID (Para preencher o modal de edição) ---
app.get('/api/orders/:id', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    db.get("SELECT * FROM orders WHERE id = ?", [req.params.id], (err, row) => {
        if (err) return res.status(500).json({ success: false, msg: 'Erro ao buscar encomenda.' });
        if (!row) return res.status(404).json(null);
        if (!['admin', 'employee'].includes(req.session.role) && String(row.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ success: false, msg: 'Acesso negado a esta encomenda.' });
        }
        res.json(row);
    });
});
// ==============================================================
// ROTA RECRIADA: BUSCAR ENCOMENDAS POR CLIENTE (PARA O NOVO BOX)
// ==============================================================
app.get('/api/orders/by-client/:clientId', (req, res) => {
    const clientId = req.params.clientId;

    // MÁGICA: Adicionamos ORDER BY id DESC para pegar a mais nova primeiro!
    const sql = `
        SELECT id, code, description, lote
        FROM orders
        WHERE client_id = ? AND (deleted = 0 OR deleted IS NULL)
        ORDER BY id DESC
    `;

    db.all(sql, [clientId], (err, rows) => {
        if (err) {
            console.error("Erro ao buscar encomendas do cliente:", err);
            return res.json([]);
        }
        res.json(rows || []);
    });
});
// ==========================================================
// 🌟 ROTA POST: ATUALIZAÇÃO EM MASSA (BLINDADA)
// ==========================================================
const recentBulkDispatches = new Map();

app.post('/api/orders/bulk-update-status', express.json(), (req, res) => {
    try {
        if (!req.session || !req.session.userId || !['admin', 'employee'].includes(req.session.role)) {
            return res.status(403).json({ success: false, message: "Acesso Negado." });
        }

        const rawIds = req.body.ids || req.body.orderIds || [];
        const ids = [...new Set(rawIds.map(x => Number(x)).filter(n => Number.isFinite(n) && n > 0))];
        const status = (req.body.status || '').trim();

        if (ids.length === 0) {
            return res.status(400).json({ success: false, message: "Nenhum ID fornecido." });
        }
        if (!status) {
            return res.status(400).json({ success: false, message: "Status não fornecido." });
        }

        // Trava anti-duplo-clique (30 segundos)
        const dispatchKey = `${status}:${ids.slice().sort((a,b)=>a-b).join(',')}`;
        const now = Date.now();
        if (recentBulkDispatches.has(dispatchKey) && (now - recentBulkDispatches.get(dispatchKey)) < 30000) {
            return res.json({ success: true, updated: ids.length, message: "Atualização já processada." });
        }
        recentBulkDispatches.set(dispatchKey, now);
        for (const [k, ts] of recentBulkDispatches.entries()) {
            if (now - ts > 60000) recentBulkDispatches.delete(k);
        }

        const placeholders = ids.map(() => '?').join(',');
        const sqlUpdate = `UPDATE orders SET status = ? WHERE id IN (${placeholders})`;

        db.run(sqlUpdate, [status, ...ids], function(err) {
            if (err) {
                console.error("❌ Erro DB Update:", err);
                return res.status(500).json({ success: false, message: "Erro no banco de dados." });
            }

            const updatedCount = this.changes || ids.length;
            res.json({ success: true, updated: updatedCount, message: "Atualizado com sucesso" });

            setTimeout(() => {
                const sqlSelect = `
                    SELECT DISTINCT o.id, o.code, o.description, u.id as client_id, u.name, u.phone
                    FROM orders o
                    JOIN users u ON o.client_id = u.id
                    WHERE o.id IN (${placeholders})
                `;

                db.all(sqlSelect, ids, (errSel, rows) => {
                    if (errSel || !rows || rows.length === 0) return;

                    // Agrupa encomendas por cliente/telefone para enviar UMA unica mensagem por cliente
                    const porCliente = new Map();

                    for (const row of rows) {
                        const tituloAviso = "Atualização de Encomenda";
                        const msgAviso = `Sua encomenda ${row.code} mudou para: ${status}`;
                        db.run("INSERT INTO notifications (client_id, title, message, is_read) VALUES (?, ?, ?, 0)",
                            [row.client_id, tituloAviso, msgAviso], () => {});

                        if (typeof enviarNotificacaoNaTela === 'function') {
                            enviarNotificacaoNaTela(row.client_id, tituloAviso, msgAviso, "/dashboard-client.html");
                        }

                        if (!row.phone) continue;
                        let cleanPhone = String(row.phone).replace(/\D/g, '');
                        if (cleanPhone.length === 10 || cleanPhone.length === 11) {
                            cleanPhone = '55' + cleanPhone;
                        }
                        if (cleanPhone.length < 8) continue;

                        if (!porCliente.has(cleanPhone)) {
                            porCliente.set(cleanPhone, {
                                name: row.name || 'Cliente',
                                items: []
                            });
                        }
                        porCliente.get(cleanPhone).items.push({
                            code: row.code,
                            desc: row.description || 'Encomenda'
                        });
                    }

                    for (const [cleanPhone, info] of porCliente.entries()) {
                        let zapMsg = '';
                        if (info.items.length === 1) {
                            const it = info.items[0];
                            zapMsg = `Olá, *${info.name}*! 👋\n\nAtualização da *Mané Cargo* para o seu envio (*${it.desc}* / Código: *${it.code}*):\n\n📍 Novo status: *${status}*`;
                        } else {
                            const listaCodigos = info.items.map(it => `• *${it.code}* (${it.desc})`).join('\n');
                            zapMsg = `Olá, *${info.name}*! 👋\n\nAtualização da *Mané Cargo* para as suas *${info.items.length} encomendas*:\n${listaCodigos}\n\n📍 Novo status: *${status}*`;
                        }

                        db.run("INSERT INTO zap_queue (numero, tipo, conteudo) VALUES (?, 'text', ?)", [cleanPhone, zapMsg]);
                    }
                });
            }, 100);
        });
    } catch (eMain) {
        console.error("❌ Erro fatal na rota bulk-update-status:", eMain);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: "Erro interno no servidor." });
        }
    }
});
app.delete('/api/orders/:id', (req, res) => {
    if (!req.session || !req.session.userId || !['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json({ success: false, message: 'Sem permissão' });
    }

    const id = Number(req.params.id);
    db.get("SELECT code FROM orders WHERE id = ?", [id], (err, row) => {
        const orderCode = row ? row.code : 'Desconhecido';
        db.serialize(() => {
            db.run("UPDATE boxes SET order_id = NULL WHERE order_id = ?", [id]);
            db.run("DELETE FROM orders WHERE id = ?", [id], function(errDel) {
                if (errDel) {
                    console.error("Erro ao excluir encomenda:", errDel);
                    return res.json({ success: false, message: "Erro ao excluir." });
                }
                const reason = `🗑️ Apagou Definitivamente a Encomenda: ${orderCode} (ID: ${id})`;
                if (typeof logSystemAction === 'function') logSystemAction(req, 'Exclusão de Encomenda', reason);
                res.json({ success: true });
            });
        });
    });
});

// ==========================================
// ROTA: DELETAR BOX (MANDA PARA A LIXEIRA)
// ==========================================
app.post('/api/boxes/delete', (req, res) => {
    const boxId = req.body.id;

    if (!boxId) {
        return res.json({ success: false, msg: "ID da caixa não fornecido." });
    }

    // Faz o "Soft Delete" (esconde a caixa marcando deleted = 1)
    db.run("UPDATE boxes SET deleted = 1 WHERE id = ?", [boxId], function(err) {
        if (err) {
            console.error("Erro ao deletar box:", err);
            return res.json({ success: false, msg: "Erro ao deletar a caixa." });
        }
        res.json({ success: true, msg: "Caixa deletada com sucesso!" });
    });
});
// Certifique-se que a rota está assim:
app.get('/api/users-all', (req, res) => {
    // Permite ADMIN e EMPLOYEE. Só bloqueia se não estiver logado ou se for CLIENTE.
    if (!['admin', 'employee'].includes(req.session.role)) {
        return res.status(403).json([]);
    }

    db.all("SELECT id, name, email, role FROM users", (err, rows) => {
        res.json(rows || []);
    });
});
// --- ROTA: Listar Funcionários (Para o Admin) ---
app.get('/api/admin/employees', (req, res) => {
    // Verifica se é admin
    if (!req.session.role || req.session.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Sem permissão' });
    }

    // Busca apenas usuários com cargo 'employee'
    db.all("SELECT id, name, email, active, phone FROM users WHERE role = 'employee'", (err, rows) => {
        if (err) {
            console.error(err);
            return res.json({ success: false, employees: [] });
        }
        res.json({ success: true, employees: rows });
    });
});

// --- ROTA: Ativar/Desativar Funcionário ---
app.post('/api/admin/toggle-employee', (req, res) => {
    if (!req.session.role || req.session.role !== 'admin') return res.status(403).json({});

    const { id, active } = req.body;
    db.run("UPDATE users SET active = ? WHERE id = ? AND role = 'employee'", [active, id], (err) => {
        res.json({ success: !err });
    });
});
// --- ROTA: Pegar dados do Usuário Logado (Para o Painel) ---
app.get('/api/user/me', (req, res) => {
    if (req.session.user) {
        res.json({
            success: true,
            name: req.session.user.name,
            profile_pic: req.session.user.profile_pic
        });
    } else {
        res.json({ success: false });
    }
});
// Função auxiliar para o servidor Node.js "esperar" o banco de dados responder
const queryDB = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};
app.post('/api/cici/chat', async (req, res) => {
    try {
        const { text, userContext, image, isFirstMessage, lang, history } = req.body;
        const userId = req.session.userId;
        const userRole = req.session.role;

        let dadosExtras = "";
        if (userId) {
            const orders = await new Promise((resolve) => {
                db.all("SELECT code, status FROM orders WHERE client_id = ? AND (deleted = 0 OR deleted IS NULL) ORDER BY id DESC LIMIT 3", [userId], (err, rows) => {
                    resolve(rows || []);
                });
            });
            if (orders.length > 0) {
                dadosExtras = "\nENCOMENDAS ATUAIS DO USUÁRIO:\n" + orders.map(o => `- ${o.code}: ${o.status}`).join('\n');
            }
        }

        let ferramentasAyla = [];

        if (userRole !== 'client') {
            ferramentasAyla = [{
                functionDeclarations: [
                    {
                        name: "buscarCliente",
                        description: "Busca clientes pelo nome. Retorna dados do cliente e da última encomenda dele.",
                        parameters: {
                            type: "OBJECT",
                            properties: {
                                nomeBusca: { type: "STRING", description: "Nome ou parte do nome do cliente" }
                            },
                            required: ["nomeBusca"]
                        }
                    },
                    {
                        name: "criarEncomenda",
                        description: "Cria uma nova encomenda no sistema.",
                        parameters: {
                            type: "OBJECT",
                            properties: {
                                client_id: { type: "INTEGER" },
                                code: { type: "STRING" },
                                description: { type: "STRING" },
                                weight: { type: "NUMBER" },
                                status: { type: "STRING" },
                                lote: { type: "STRING" }
                            },
                            required: ["client_id", "code", "weight", "status"]
                        }
                    },
                    {
                        name: "criarBox",
                        description: "Cria um box/caixa para uma encomenda.",
                        parameters: {
                            type: "OBJECT",
                            properties: {
                                client_id: { type: "INTEGER" },
                                order_id: { type: "INTEGER" },
                                box_code: { type: "STRING", description: "O número do box (ex: Box 1, Box 2)" },
                                products: { type: "STRING" },
                                amount: { type: "NUMBER" },
                                lote: { type: "STRING" }
                            },
                            required: ["client_id", "order_id", "box_code"]
                        }
                    },
                    // 👇 1. AQUI ENTROU A NOVA FERRAMENTA DE FATURAS!
                    {
                        name: "criarFatura",
                        description: "Cria faturas financeiras separadas para boxes específicos de um cliente.",
                        parameters: {
                            type: "OBJECT",
                            properties: {
                                client_id: { type: "INTEGER" },
                                boxes: {
                                    type: "ARRAY",
                                    description: "Lista com os códigos dos boxes solicitados (Ex: ['BOX 1', 'BOX 2'])",
                                    items: { type: "STRING" }
                                },
                                nf_amount: {
                                    type: "NUMBER",
                                    description: "Valor da Nota Fiscal dos produtos, se o usuário informar."
                                }
                            },
                            required: ["client_id", "boxes"]
                        }
                    }
                ]
            }];
        }

        // 🧠 O CÉREBRO DA CICÍ REFORMULADO - VERSÃO SUPER INTELIGENTE (COM CRIOULO!)
        const systemPrompt = `Você é a Ayla 18.0, a IA suprema e Agente Autônoma da Mané Cargo.
        Usuário atual: ${userContext.name || 'Desconhecido'} (Nível: ${userRole}). Tela: ${userContext.currentPage}.
        ${dadosExtras}
        Idioma: ${lang || 'pt-BR'}

        🗣️ REGRAS DE IDIOMA (CRIOULO DA GUINÉ-BISSAU E PORTUGUÊS):
        - DETECÇÃO AUTOMÁTICA: Se o usuário enviar uma mensagem falando em Crioulo da Guiné-Bissau (Kriol), você DEVE responder 100% em Crioulo da Guiné-Bissau.
        - Se o usuário falar em Português, responda em Português.

        🛑 MODO ANTI-FALHAS (À PROVA DE ERROS E IMPREVISTOS):
        - NUNCA ADIVINHE DADOS: Se o usuário pedir para criar um box, encomenda ou fatura e NÃO informar detalhes obrigatórios (como Peso, Valor, Produtos ou Número do Box), PARE E PERGUNTE. Exemplo: "Claro! Mas qual é o peso da encomenda?" ou "Qual o número desse box?".
        - BUSCA INTELIGENTE: Se você usar a ferramenta 'buscarCliente' e não retornar nada, não invente dados. Diga: "Puxa, não encontrei ninguém com esse nome. Pode conferir como está escrito?"
        - CONFIANÇA CEGA NO BANCO: Você não tem memória própria de clientes. Toda vez que citarem um nome, use 'buscarCliente' ANTES de qualquer outra coisa.

        REGRAS DE BANCO DE DADOS (FERRAMENTAS):
        1. CRIAR ENCOMENDA: Use 'buscarCliente' para achar o ID. Se tiver todos os dados (peso, status, etc), chame 'criarEncomenda'. Se faltar algo, pergunte.
        2. CRIAR BOX: Use 'buscarCliente'. Confirme com o usuário o número do box e os produtos. Só depois chame 'criarBox'.
        3. CRIAR FATURAS: Use 'buscarCliente' para pegar o ID. Se o usuário pedir boxes específicos, chame 'criarFatura' mandando a lista exata (Ex: ['BOX 1', 'BOX 2']).
        ⚠️ IMPORTANTE: Se o banco de dados retornar um "erro" na ferramenta, AVISE o usuário qual foi o problema imediatamente. Nunca diga que deu certo se a ferramenta retornar erro.

        ⚡ PODERES DE CONTROLE DE TELA E IMPRESSÃO (OBRIGATÓRIO):
        As palavras sozinhas não funcionam no sistema visual. Você DEVE escrever as TAGS ocultas no final da sua frase para a mágica acontecer.
        - Abrir Aba Etiquetas: [ACTION:nav:labels-view]
        - Abrir Aba Faturas: [ACTION:nav:billing-view]
        - Imprimir: [ACTION:print:CODIGO:QUANTIDADE]

        ⚠️ COMO IMPRIMIR ETIQUETAS PERFEITAMENTE (SIGA A ORDEM RIGOROSAMENTE):
        1º PASSO: Use 'buscarCliente' para encontrar o "code" da encomenda (Ex: MC-5555).
        2º PASSO: Se o usuário NÃO disser a quantidade, pergunte a quantidade primeiro. NUNCA imprima sem saber a quantidade.
        3º PASSO: Com CÓDIGO e QUANTIDADE em mãos, sua resposta final DEVE ter a confirmação e as tags juntas.
        Exemplo Exato: "Com certeza! Imprimindo 1 etiqueta para o Mamadu agora mesmo. [ACTION:nav:labels-view] [ACTION:print:MC-5555:1]"

        IMPORTANTE: Nunca explique essas tags de ACTION para o usuário. Apenas aja.`;

        let messageParts = [{ text: text || "Olá!" }];
        if (image) {
            messageParts.push({
                inlineData: {
                    data: image.split(',')[1],
                    mimeType: image.split(';')[0].split(':')[1]
                }
            });
        }

        let historicoCompleto = [
            { role: "user", parts: [{ text: systemPrompt }] },
            { role: "model", parts: [{ text: "Entendido. Serei estrita com as tags de ACTION." }] }
        ];

        if (history && Array.isArray(history)) {
            historicoCompleto = historicoCompleto.concat(history);
        }

        const chatParams = { history: historicoCompleto };
        if (ferramentasAyla.length > 0) chatParams.tools = ferramentasAyla;

        const chat = model.startChat(chatParams);
        // 🚀 Início da conversa
        let result = await chat.sendMessage(messageParts);
        let response = result.response;

        // 🔄 LOOP MÁGICO: Enquanto a Ayla quiser chamar ferramentas, a gente executa
        while (response.functionCalls() && response.functionCalls().length > 0) {
            const functionCalls = response.functionCalls();
            const functionResponses = [];

            for (const call of functionCalls) {
                let functionResult = {};
                console.log(`🤖 [CICÍ] Acionou a ferramenta: ${call.name}`, call.args);

                if (call.name === "buscarCliente") {
                    const clientesInfo = await new Promise((resolve) => {
                        const sql = `
                            SELECT u.id as client_id, u.name, o.id as order_id, o.code, o.description as products, o.price as amount, o.lote
                            FROM users u
                            LEFT JOIN orders o ON u.id = o.client_id AND (o.deleted = 0 OR o.deleted IS NULL)
                            WHERE u.role = 'client' AND u.name LIKE ?
                            ORDER BY o.id DESC LIMIT 1
                        `;
                        db.all(sql, [`%${call.args.nomeBusca}%`], (err, rows) => {
                            resolve(rows || []);
                        });
                    });
                    functionResult = { resultado: clientesInfo.length > 0 ? clientesInfo : "Nenhum cliente encontrado." };
                }

                else if (call.name === "criarEncomenda") {
                    const args = call.args;
                    functionResult = await new Promise((resolve) => {
                        const cleanCode = args.code ? args.code.trim() : '';

                        // 1. Verifica se já existe um código (como no processo manual)
                        db.get("SELECT id, deleted FROM orders WHERE LOWER(code) = LOWER(?)", [cleanCode], (err, existingOrder) => {
                            if (err) return resolve({ erro: err.message });

                            if (existingOrder && existingOrder.deleted === 1) {
                                db.run("DELETE FROM orders WHERE id = ?", [existingOrder.id]);
                            }
                            // Se existir e estiver ativo (deleted != 1), bloqueia
                            if (existingOrder && existingOrder.deleted !== 1) {
                                return resolve({ erro: `O código "${cleanCode}" já existe no sistema! Peça outro código.` });
                            }

                            // Se existir mas for fantasma, apaga primeiro
                            if (existingOrder && existingOrder.deleted === 1) {
                                db.run("DELETE FROM orders WHERE id = ?", [existingOrder.id], (errDel) => {
                                    if (!errDel) insertNovaEncomendaAyla();
                                    else resolve({ erro: "Erro ao limpar fantasma" });
                                });
                            } else {
                                insertNovaEncomendaAyla();
                            }

                            // Função interna que insere de verdade (como a salvarNovaEncomenda manual)
                            function insertNovaEncomendaAyla() {
                                db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (errSet, rowSet) => {
                                    const pricePerKg = rowSet && rowSet.value ? parseFloat(rowSet.value) : 0;
                                    const weight = parseFloat(args.weight) || 0;
                                    const totalPrice = (weight * pricePerKg).toFixed(2);
                                    const loteFinal = args.lote || 'Sem Lote';

                                    const sql = `INSERT INTO orders (client_id, code, description, weight, status, price, lote) VALUES (?, ?, ?, ?, ?, ?, ?)`;

                                    db.run(sql, [args.client_id, cleanCode, args.description || '', weight, args.status, totalPrice, loteFinal], function(errIns) {
                                        if (errIns) return resolve({ erro: errIns.message });

                                        // 🔔 IGUAL AO MANUAL: Dispara notificação no painel do cliente
                                        if (typeof enviarNotificacaoNaTela === 'function') {
                                            try {
                                                enviarNotificacaoNaTela(args.client_id, "📦 Nova Encomenda (Ayla)", `Sua encomenda ${cleanCode} foi criada.`, "/dashboard-client.html");
                                            } catch (e) { console.error("Erro notif Ayla:", e); }
                                        }

                                        resolve({ sucesso: true, mensagem: `Encomenda criada no ${loteFinal} com preço R$${totalPrice}.` });
                                    });
                                });
                            }
                        });
                    });
                }

                else if (call.name === "criarBox") {
                    const args = call.args;
                    functionResult = await new Promise((resolve) => {
                        // Limpa o código do box, igual no frontend/backend manual
                        const cleanBoxCode = args.box_code ? args.box_code.trim().toUpperCase() : '';
                        const loteFinal = args.lote || 'Sem Lote';

                        // Verifica se o código do Box está vazio após limpeza
                        if (!cleanBoxCode) {
                            return resolve({ erro: "O código do box é obrigatório." });
                        }

                        // Verifica se o Box já existe para não quebrar (UNIQUE constraint)
                        db.get("SELECT id FROM boxes WHERE UPPER(TRIM(box_code)) = ?", [cleanBoxCode], (errCheck, existingBox) => {
                            if (errCheck) return resolve({ erro: errCheck.message });

                            if (existingBox) {
                                return resolve({ erro: `O box com o código "${cleanBoxCode}" já existe no sistema! Por favor, escolha outro código.` });
                            }

                            // Insere no banco
                            db.run(
                                "INSERT INTO boxes (client_id, order_id, box_code, products, amount, lote) VALUES (?,?,?,?,?,?)",
                                [
                                    args.client_id,
                                    args.order_id || null, // Se não tiver encomenda associada, fica NULL
                                    cleanBoxCode,
                                    args.products || 'Diversos',
                                    args.amount || 0,
                                    loteFinal
                                ],
                                function(errInsert) {
                                    if (errInsert) {
                                        return resolve({ erro: errInsert.message });
                                    }

                                    // 🔔 Envia Notificação na Tela do Cliente
                                    if (typeof enviarNotificacaoNaTela === 'function') {
                                        try {
                                            enviarNotificacaoNaTela(
                                                args.client_id,
                                                "📦 Novo Box Criado!",
                                                `O seu box ${cleanBoxCode} foi registado no sistema.`,
                                                "/dashboard-client.html"
                                            );
                                        } catch (e) { console.error("Erro notif Ayla Box:", e); }
                                    }

                                    resolve({ sucesso: true, mensagem: `Box ${cleanBoxCode} criado com sucesso no ${loteFinal}!` });
                                }
                            );
                        });
                    });
                }

                else if (call.name === "criarFatura") {
    const args = call.args;
    functionResult = await new Promise((resolve) => {
        db.get("SELECT value FROM settings WHERE key = 'price_per_kg'", (errPrice, rowPrice) => {
            const pricePerKg = rowPrice && rowPrice.value ? parseFloat(rowPrice.value) : 0;
            const placeholders = args.boxes.map(() => '?').join(',');

            const queryBoxes = `
                SELECT b.id as box_id, b.box_code, b.amount as box_amount,
                       u.id as client_id, u.name, u.email, u.phone,
                       o.weight as order_weight, o.price as order_price
                FROM boxes b
                LEFT JOIN orders o ON b.order_id = o.id
                LEFT JOIN users u ON b.client_id = u.id
                WHERE b.client_id = ? AND UPPER(TRIM(b.box_code)) IN (${placeholders})
            `;

            const boxParams = args.boxes.map(b => b.trim().toUpperCase());

            db.all(queryBoxes, [args.client_id, ...boxParams], async (err, rows) => {
                if (err) return resolve({ erro: `Erro no banco: ${err.message}` });
                if (!rows || rows.length === 0) return resolve({ erro: "Nenhum box encontrado para faturar." });

                let faturasGeradas = 0;

                for (const box of rows) {
                    // 1. Calcula Valores (Frete + NF)
                    const individualWeight = parseFloat(box.order_weight) || 0;
                    const freightValue = individualWeight * pricePerKg;
                    const nfValue = args.nf_amount ? parseFloat(args.nf_amount) : 0;

                    let baseTotal = freightValue;
                    // Se o frete for zero, tenta pegar o valor manual que estava no Box/Order
                    if (baseTotal === 0) {
                        baseTotal = parseFloat(box.box_amount) || parseFloat(box.order_price) || 0;
                    }

                    const description = `Fatura do Box ${box.box_code}`;

                    // 2. Trava de Segurança Anti-Duplicata (Não cria duas faturas para o mesmo box)
                    const existeBox = await new Promise((resCheck) => {
                        db.get("SELECT id FROM invoices WHERE box_id = ? AND status = 'pending'", [box.box_id], (errC, rowC) => resCheck(rowC));
                    });

                    if (existeBox) {
                        console.log(`⚠️ Ayla evitou duplicar a fatura do box ${box.box_code}`);
                        continue; // Pula este box e vai para o próximo
                    }

                    // 3. 🔥 TRUQUE DE 1 CENTAVO ANTI-PIX CLONADO 🔥
                    let finalTotal = baseTotal + nfValue; // O total é a soma do Frete + NF
                    let isUnique = false;
                    let maxAttempts = 0;

                    while (!isUnique && maxAttempts < 50) {
                        const existeValor = await new Promise((resCheck) => {
                            db.get("SELECT id FROM invoices WHERE status = 'pending' AND amount = ?", [finalTotal], (errC, rowC) => resCheck(rowC));
                        });

                        if (existeValor) {
                            finalTotal = Math.round((finalTotal + 0.01) * 100) / 100;
                            maxAttempts++;
                        } else {
                            isUnique = true;
                        }
                    }

                    // 4. Salva no Banco com o novo padrão (nf_amount, freight_amount, valor final único)
                    await new Promise((resInsert) => {
                        db.run(
                            `INSERT INTO invoices (client_id, box_id, amount, description, status, nf_amount, freight_amount)
                             VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
                            [box.client_id, box.box_id, finalTotal, description, nfValue, freightValue],
                            function(errI) { resInsert(); }
                        );
                    });
                    faturasGeradas++;

                    // 5. Notificação na Tela (Igual ao Manual)
                    if (typeof enviarNotificacaoNaTela === 'function') {
                        try { enviarNotificacaoNaTela(box.client_id, "Nova Fatura Gerada 🧾", "Uma nova fatura acabou de ser disponibilizada no seu painel. Clique para pagar.", "/dashboard-client.html"); } catch (e) {}
                    }

                    // 6. Envia Email (Texto exato do sistema manual)
                    if (box.email && typeof sendEmailHtml === 'function') {
                        const subject = `Nova Fatura Pendente: R$ ${finalTotal.toFixed(2)}`;
                        const msgEmail = `Olá, <strong>${box.name}</strong>.<br><br>
                                     Uma nova fatura foi gerada para o seu envio: <strong>${description}</strong>.<br>
                                     Valor a pagar: <strong>R$ ${finalTotal.toFixed(2)}</strong><br><br>
                                     Acesse o seu painel de cliente na Mané Cargo para ver as opções de pagamento (PIX ou EcoBank) e anexar o seu comprovante.<br><br>
                                     <a href="${process.env.BASE_URL || 'https://manecargo.com'}" style="background:#0b4da2; color:#fff; padding:12px 25px; text-decoration:none; font-weight:bold; font-size:16px; border-radius:5px;">ACESSAR PAINEL</a>`;
                        sendEmailHtml(box.email, subject, "Pagamento Pendente", msgEmail);
                    }

                    // 7. Envia WhatsApp via Fila
                    if (box.phone) {
                        const zapMsg = `Olá, *${box.name}*! 👋\n\nUma nova fatura foi gerada na Mané Cargo para o seu envio (*${description}*).\n\n💰 *Valor Total:* R$ ${finalTotal.toFixed(2)}\n\nAcesse o seu painel agora para efetuar o pagamento via PIX ou EcoBank e anexar o seu comprovante:\n\n🔗 ${process.env.BASE_URL || 'https://manecargo.com'}`;
                        enfileirarZapTexto(box.phone, zapMsg);
                    }
                }

                if (faturasGeradas > 0) {
                    resolve({ sucesso: true, msg: "Faturas geradas com sucesso! A matemática de 1 centavo, E-mail e WhatsApp foram aplicados." });
                } else {
                    resolve({ erro: "Nenhuma fatura foi gerada pois todas já tinham cobranças pendentes (evitou duplicação)." });
                }
            });
        });
    });
}
                functionResponses.push({
                    functionResponse: { name: call.name, response: functionResult }
                });
            }

            // Envia os resultados das funções de volta para a Ayla e vê o que ela diz agora
            result = await chat.sendMessage(functionResponses);
            response = result.response;
        }

        // 🗣️ Agora sim, pegamos o texto final (depois de todas as ferramentas rodarem)
        const replyText = response.text();
        console.log("🗣️ TEXTO FINAL DA CICÍ:", replyText);
        res.json({ reply: replyText, lang: lang || 'pt-BR' });

    } catch (error) {
        console.error("❌ Erro Ayla:", error.message);
        if (error.status === 429 || error.message.includes('429')) {
            return res.status(429).json({ reply: "Estou superaquecida com muitos pedidos ao mesmo tempo! 😅 Espere 1 minutinho e me fale de novo.", isQuotaError: true });
        }
        res.status(500).json({ reply: "Tive um soluço técnico aqui no meu servidor." });
    }
});
async function notifyUser(userId, title, message) {
    db.get("SELECT push_subscription FROM users WHERE id = ?", [userId], (err, row) => {
        if (row && row.push_subscription) {
            const subscription = JSON.parse(row.push_subscription);
            const payload = JSON.stringify({
                title: title,
                body: message,
                icon: '/logo.png',
                badge: '/logo.png'
            });

            console.log(`🚀 Tentando enviar push para o usuário ${userId}...`);

            webpush.sendNotification(subscription, payload)
                .then(result => {
                    console.log("✅ Resposta do Servidor Push (Google/Apple):", result.statusCode);
                })
                .catch(error => {
                    console.error("❌ Erro Real no envio:", error.statusCode, error.body);
                });
        } else {
            console.log(`⚠️ Usuário ${userId} não tem um celular registrado no banco.`);
        }
    });
}



app.post('/api/notifications/subscribe', (req, res) => {
    const userId = req.session && req.session.userId;
    if (!userId) return res.status(401).json({ success: false, msg: 'Não logado' });
    const subString = JSON.stringify(req.body || {});
    db.run("UPDATE users SET push_subscription = ? WHERE id = ?", [subString, userId], (err) => {
        if (err) return res.status(500).json({ success: false });
        console.log(`🔔 Notificação vinculada permanentemente ao User ID: ${userId}`);
        res.status(201).json({ success: true });
    });
});
// Exemplo dentro da rota de atualização de pacotes:
app.post('/api/update-package', (req, res) => {
    const { code, newStatus, clientId } = req.body;

    db.run("UPDATE orders SET status = ? WHERE code = ?", [newStatus, code], function(err) {
        if (!err) {
            // DISPARA A NOTIFICAÇÃO ESTILO SHEIN!
            notifyUser(clientId, "📦 Mané Cargo: Status Atualizado", `Sua encomenda ${code} agora está: ${newStatus}`);
        }
        res.json({ success: true });
    });
});

app.get('/disparar-meu-push', (req, res) => {
    const userId = req.session.userId; // Pega o ID de quem está logado navegando
    if (!userId) return res.send("Erro: Você precisa estar logado no navegador para testar!");

    // Chama a função que criamos antes
    notifyUser(userId, "Mané Cargo", "Sua encomenda chegou! 📦🚀");

    res.send("<h1>Comando enviado!</h1><p>Verifique a tela do seu celular agora.</p>");
});

// Rota para marcar a encomenda como impressa no banco de dados
app.post('/api/orders/mark-printed', (req, res) => {
    const { orderId } = req.body;

    if (!orderId) {
        return res.status(400).json({ error: "ID da encomenda não fornecido." });
    }

    const query = "UPDATE orders SET is_printed = 1 WHERE id = ?";

    db.run(query, [orderId], function(err) {
        if (err) {
            console.error("❌ Erro ao atualizar status de impressão:", err.message);
            return res.status(500).json({ error: "Erro interno ao atualizar banco." });
        }

        res.json({
            success: true,
            message: `Encomenda ${orderId} marcada como impressa.`
        });
    });
});
// ==========================================
// ROTA PARA LISTAR AS FATURAS COM OS VOLUMES
// ==========================================
app.get('/api/invoices', (req, res) => {
    const sql = `
        SELECT
            invoices.*,
            users.name as client_name,
            boxes.box_code,
            CASE
                WHEN boxes.volumes > 1 THEN boxes.volumes
                WHEN orders.volumes > 1 THEN orders.volumes
                ELSE 1
            END as volumes
        FROM invoices
        LEFT JOIN users ON invoices.client_id = users.id
        LEFT JOIN boxes ON invoices.box_id = boxes.id
        LEFT JOIN orders ON boxes.order_id = orders.id
        ORDER BY invoices.id DESC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) {
            console.error("Erro ao buscar faturas:", err.message);
            return res.status(500).json({ error: "Erro no banco de dados." });
        }
        res.json(rows);
    });
});
// --- CONFIRMAR ENTREGA E SALVAR FOTO NO BANCO + ENVIO ZAP AUTOMÁTICO ---
app.post('/api/orders/:code/deliver', (req, res) => {
    const orderCode = req.params.code;
    const proofImage = req.body.proofImage || null; // Pega a foto que veio do celular

    // 1. Atualiza o status e salva a imagem
    const sqlUpdate = `UPDATE orders SET status = 'Entregue', proof_image = ? WHERE code = ?`;

    db.run(sqlUpdate, [proofImage, orderCode], function(err) {
        if (err) return res.status(500).json({ error: "Erro no banco ao salvar entrega" });
        if (this.changes === 0) return res.status(404).json({ error: "Código não encontrado" });

        console.log(`\n📦 [ENTREGA] Encomenda ${orderCode} marcada como Entregue no banco.`);

        // 2. CORREÇÃO: Busca o nome e telefone do dono usando APENAS a tabela users (u.name, u.phone)
        const sqlUser = `
            SELECT u.name as user_name, u.phone as user_phone
            FROM orders o
            JOIN users u ON o.client_id = u.id
            WHERE o.code = ?
        `;

        db.get(sqlUser, [orderCode], async (errUser, row) => {
            if (errUser) {
                console.error("❌ [ZAP] Erro ao buscar dados do cliente:", errUser.message);
                return res.json({ success: true, message: "Entrega registrada, mas erro ao buscar cliente para o Zap." });
            }

            if (!row) {
                console.log(`⚠️ [ZAP] Cliente não encontrado no banco para a encomenda ${orderCode}.`);
                return res.json({ success: true, message: "Entrega salva! (Sem Zap: cliente não encontrado)" });
            }

            // Pega os dados direto do usuário encontrado
            const finalName = row.user_name || 'Cliente';
            const finalPhone = row.user_phone;

            if (!finalPhone) {
                console.log(`⚠️ [ZAP] Cliente ${finalName} da encomenda ${orderCode} não tem telefone cadastrado. Foto não enviada.`);
                return res.json({ success: true, message: "Entrega salva! (Sem Zap: cliente sem telefone)" });
            }

            // 3. Enfileira o comprovante de entrega (foto ou texto) na fila oficial do WhatsApp
            if (proofImage && proofImage.includes(',')) {
                const base64Data = proofImage.split(',')[1];
                const msg = `Olá *${finalName}*! 🎉\n\nSua encomenda *${orderCode}* acaba de ser entregue com sucesso pela Mané Cargo!\n\nSegue a foto do comprovante de entrega:`;
                enfileirarZapImagem(finalPhone, base64Data, msg, 'comprovante.jpg');
            } else {
                const msgText = `Olá *${finalName}*! 🎉\n\nSua encomenda *${orderCode}* acaba de ser entregue com sucesso pela Mané Cargo!`;
                enfileirarZapTexto(finalPhone, msgText);
            }

            // Retorna o sucesso para o frontend (fecha a tela na hora pro entregador)
            res.json({ success: true, message: "Entrega registrada com sucesso!" });
        });
    });
});
// --- DESFAZER ENTREGA E APAGAR FOTO (NOVO) ---
app.post('/api/orders/:code/undo-delivery', (req, res) => {
    const orderCode = req.params.code;

    // Atualiza o status de volta para 'Pendente' e limpa (apaga) a foto de comprovante
    const sqlUpdate = `UPDATE orders SET status = 'Pendente', proof_image = NULL WHERE code = ?`;

    db.run(sqlUpdate, [orderCode], function(err) {
        if (err) return res.status(500).json({ success: false, message: "Erro no banco ao desfazer entrega" });
        if (this.changes === 0) return res.status(404).json({ success: false, message: "Código não encontrado" });

        console.log(`🔄 [ENTREGA] Entrega desfeita para a encomenda ${orderCode}. Status voltou para Pendente e foto foi apagada.`);

        // Como o Zap já foi enviado para o cliente, não mandamos outra mensagem de "erro",
        // apenas deixamos o entregador corrigir a foto no sistema e enviar a nova entrega depois.
        res.json({ success: true, message: "Entrega desfeita com sucesso!" });
    });
});
// ==========================================
// ROTA: EXCLUIR CLIENTE (Apenas Admin)
// ==========================================
app.delete('/api/admin/clients/:id', (req, res) => {
    // 1. Verifica se quem está tentando excluir é realmente o Administrador
    if (!req.session.role || req.session.role !== 'admin') {
        return res.status(403).json({ success: false, msg: 'Acesso negado. Apenas administradores podem excluir clientes.' });
    }

    const clientId = req.params.id;

    // 2. Apaga o usuário do banco de dados (Garante que só apaga se for 'client')
    db.run("DELETE FROM users WHERE id = ? AND role = 'client'", [clientId], function(err) {
        if (err) {
            console.error("Erro ao excluir cliente:", err);
            return res.status(500).json({ success: false, msg: 'Erro interno ao excluir cliente do banco de dados.' });
        }

        // Verifica se realmente apagou alguém
        if (this.changes > 0) {
            logSystemAction(req, "EXCLUIR CLIENTE", `Cliente ID: ${clientId} foi excluído do sistema.`);
            res.json({ success: true, msg: 'Cliente excluído com sucesso!' });
        } else {
            res.status(404).json({ success: false, msg: 'Cliente não encontrado ou já excluído.' });
        }
    });
});
// ==========================================
// ROTA: EXCLUIR PRÓPRIA CONTA (Apenas Cliente)
// ==========================================
app.delete('/api/client/me', (req, res) => {
    // 1. Verifica se quem está acessando é realmente um cliente logado
    if (!req.session.userId || req.session.role !== 'client') {
        return res.status(403).json({ success: false, msg: 'Acesso negado.' });
    }

    const clientId = req.session.userId;

    // 2. Apaga o usuário do banco de dados usando o ID da sessão
    db.run("DELETE FROM users WHERE id = ? AND role = 'client'", [clientId], function(err) {
        if (err) {
            console.error("Erro ao excluir conta do cliente:", err);
            return res.status(500).json({ success: false, msg: 'Erro interno ao excluir conta.' });
        }

        if (this.changes > 0) {
            // Registra a ação no sistema e destrói a sessão (desloga o usuário)
            if (typeof logSystemAction === 'function') {
                logSystemAction(req, "EXCLUIR CONTA", `O cliente ID: ${clientId} excluiu a própria conta.`);
            }
            req.session.destroy();
            res.json({ success: true, msg: 'Conta excluída com sucesso!' });
        } else {
            res.status(404).json({ success: false, msg: 'Conta não encontrada ou já excluída.' });
        }
    });
});
// ==============================================================
// 🌟 ROTA DE ATUALIZAÇÃO EM MASSA DE STATUS (INTEGRADA COM ZAP QUEUE)
// ==============================================================
// [ROTA DUPLICADA REMOVIDA]
// ==========================================
// ROTA: ENTREGAR OS AVISOS DA CICÍ PARA O MANÉ
// ==========================================
app.get('/api/cici-avisos', (req, res) => {
    // Se o usuário não for admin, não mostra nada
    if (req.session.role !== 'admin') {
        return res.json({ avisos: [] });
    }

    if (!global.ciciAvisos || global.ciciAvisos.length === 0) {
        return res.json({ avisos: [] });
    }

    // Pega os avisos para mandar pro Mané e esvazia a caixinha (para não repetir)
    const mensagens = [...global.ciciAvisos];
    global.ciciAvisos = [];

    res.json({ avisos: mensagens });
});
// ==============================================================
// 🏦 ROTA PARA GERAR PIX (INTELIGENTE: LOGÍSTICA E LOJA)
// ==============================================================
app.get('/api/gerar-pix/:banco/:id_fatura', (req, res) => {
    const { banco, id_fatura } = req.params;

    // 1. Busca a chave PIX configurada dinamicamente pelo Admin no painel Mané Cargo
    db.all("SELECT key, value FROM company_settings WHERE key IN ('pix_key', 'pix_holder', 'pix_city', 'cora_pix_key', 'cora_pix_holder', 'cora_pix_city')", [], (cfgErr, cfgRows) => {
        const cfg = {};
        (cfgRows || []).forEach(r => { cfg[r.key] = r.value; });
        const bancoKey = String(banco || '').toLowerCase();
        const isCora = (bancoKey === 'cora' || bancoKey === 'c6');
        const chavePix = isCora
            ? (cfg.cora_pix_key || process.env.CORA_PIX_KEY || "957f2f76-de64-4771-b996-04495b873574").trim()
            : (cfg.pix_key || process.env.PIX_KEY || "").trim();
        const nomeTitular = isCora
            ? (cfg.cora_pix_holder || "AGENCIA IBI BRAZIL").trim().toUpperCase().slice(0, 25)
            : (cfg.pix_holder || "MANE CARGO LOGISTICA").trim().toUpperCase().slice(0, 25);
        const cidadeTitular = isCora
            ? (cfg.cora_pix_city || cfg.pix_city || "SAO PAULO").trim().toUpperCase().slice(0, 15)
            : (cfg.pix_city || "SAO PAULO").trim().toUpperCase().slice(0, 15);

        if (!chavePix) {
            return res.status(400).json({ erro: "Chave PIX ainda não configurada pela administração da Mané Cargo." });
        }

    // ==========================================================
    // 🛍️ ROTA A: É UM PEDIDO DA LOJA? (Verifica se começa com STORE-)
    // ==========================================================
    if (id_fatura.startsWith('STORE-')) {
        const orderId = id_fatura.replace('STORE-', ''); // Tira a palavra STORE- para pegar só o número

        db.get("SELECT client_id, total_brl FROM store_orders WHERE id = ?", [orderId], (err, pedidoLoja) => {
            if (err || !pedidoLoja) {
                return res.status(404).json({ erro: 'Pedido da loja não encontrado' });
            }
            if (!['admin', 'employee'].includes(req.session.role) && String(pedidoLoja.client_id) !== String(req.session.userId)) {
                return res.status(403).json({ erro: 'Acesso negado a este pedido.' });
            }

            const valorFatura = pedidoLoja.total_brl;

            // Fabrica o código mágico na hora com o ID da Loja!
            const codigoPronto = gerarPixCopiaECola(chavePix, nomeTitular, cidadeTitular, valorFatura, `LOJA${orderId}`);

            // Devolve pro cliente
            return res.json({
                sucesso: true,
                pix_copia_cola: codigoPronto,
                valor: valorFatura,
                banco_escolhido: banco
            });
        });
        return; // Sai da função aqui, para não tentar rodar o código de baixo
    }

    // ==========================================================
    // 📦 ROTA B: É UMA FATURA NORMAL DE ENVIO DE CAIXA (O seu original)
    // ==========================================================
    db.get("SELECT client_id, amount FROM invoices WHERE id = ?", [id_fatura], (err, fatura) => {
        if (err || !fatura) {
            return res.status(404).json({ erro: 'Fatura não encontrada' });
        }
        if (!['admin', 'employee'].includes(req.session.role) && String(fatura.client_id) !== String(req.session.userId)) {
            return res.status(403).json({ erro: 'Acesso negado a esta fatura.' });
        }

        const valorFatura = fatura.amount;

        // Fabrica o código mágico na hora!
        const codigoPronto = gerarPixCopiaECola(chavePix, nomeTitular, cidadeTitular, valorFatura, `FAT${id_fatura}`);

        // Devolve pro cliente
        res.json({
            sucesso: true,
            pix_copia_cola: codigoPronto,
            valor: valorFatura,
            banco_escolhido: banco
        });
    });
});
    });
// =======================================================
// 👑 PAINEL ADMIN DA LOJA - GESTÃO DE PEDIDOS
// =======================================================

// 1. Buscar todos os pedidos da loja (com seus itens)
app.get('/api/admin/store/orders', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin' && req.session.role !== 'employee') return res.status(403).json({ success: false, msg: 'Acesso restrito à equipe.' });

    const sql = 'SELECT * FROM store_orders ORDER BY created_at DESC';
    db.all(sql, [], (err, orders) => {
        if (err) {
            console.error('Erro ao buscar pedidos da loja:', err);
            return res.status(500).json({ success: false, msg: 'Erro ao buscar pedidos.' });
        }
        db.all('SELECT * FROM store_order_items', [], (err2, allItems) => {
            if (err2) {
                console.error('Erro ao buscar itens da loja:', err2);
                return res.status(500).json({ success: false, msg: 'Erro ao buscar itens.' });
            }
            const safeOrders = Array.isArray(orders) ? orders : [];
            const safeItems = Array.isArray(allItems) ? allItems : [];
            const pedidosCompletos = safeOrders.map(order => ({
                ...order,
                items: safeItems.filter(i => i.order_id === order.id)
            }));
            res.json({ success: true, orders: pedidosCompletos });
        });
    });
});

// =======================================================
// 🛒 ROTA: ATUALIZAR STATUS DO PEDIDO E BAIXAR ESTOQUE
// =======================================================
app.post('/api/admin/store/orders/status', (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    if (req.session.role !== 'admin') return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });

    const orderId = Number(req.body && req.body.order_id);
    const newStatus = typeof (req.body && req.body.new_status) === 'string' ? req.body.new_status.trim() : '';
    const ALLOWED_STATUSES = ['pending', 'Aguardando Pagamento', 'Em Análise', 'Pago', 'Em Separação', 'Enviado', 'Entregue', 'Cancelado'];

    if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ success: false, msg: 'ID de pedido inválido.' });
    }
    if (!ALLOWED_STATUSES.includes(newStatus)) {
        return res.status(400).json({ success: false, msg: 'Status inválido.' });
    }

    db.get('SELECT id, status, linked_order_id FROM store_orders WHERE id = ?', [orderId], (err, order) => {
        if (err) {
            console.error('Erro ao buscar pedido da loja:', err);
            return res.status(500).json({ success: false, msg: 'Erro ao consultar pedido.' });
        }
        if (!order) return res.status(404).json({ success: false, msg: 'Pedido não encontrado.' });

        const cargoStatusMap = {
            'Pago': 'Recebido no Hub - Pago',
            'Enviado': 'Em Trânsito Internacional',
            'Entregue': 'Entregue ao Destinatário',
            'Cancelado': 'Cancelado'
        };

        const syncLinkedOrder = (cb) => {
            if (cargoStatusMap[newStatus] && order.linked_order_id) {
                db.run('UPDATE orders SET status = ? WHERE id = ?', [cargoStatusMap[newStatus], order.linked_order_id], (syncErr) => {
                    if (syncErr) console.error('Erro ao sincronizar rastreio do pedido:', syncErr);
                    cb();
                });
            } else {
                cb();
            }
        };

        if (newStatus === 'Cancelado') {
            db.run(
                "UPDATE store_orders SET status = 'Cancelado' WHERE id = ? AND COALESCE(status, '') != 'Cancelado'",
                [orderId],
                function(err2) {
                    if (err2) {
                        console.error('Erro ao cancelar pedido:', err2);
                        return res.status(500).json({ success: false, msg: 'Erro ao atualizar estado.' });
                    }
                    if (this.changes === 0) {
                        return res.json({ success: true, msg: 'Pedido já estava cancelado.' });
                    }
                    db.all('SELECT product_id, quantity FROM store_order_items WHERE order_id = ?', [orderId], (err3, items) => {
                        if (err3) {
                            console.error('Erro ao buscar itens para devolução de estoque:', err3);
                            return syncLinkedOrder(() => res.json({ success: true, msg: 'Pedido cancelado (verifique estoque manualmente).' }));
                        }
                        const list = Array.isArray(items) ? items : [];
                        if (!list.length) {
                            return syncLinkedOrder(() => res.json({ success: true, msg: 'Status atualizado com sucesso!' }));
                        }
                        let pending = list.length;
                        const done = () => {
                            pending--;
                            if (pending === 0) {
                                syncLinkedOrder(() => res.json({ success: true, msg: 'Status atualizado e estoque devolvido com sucesso!' }));
                            }
                        };
                        list.forEach(item => {
                            const qty = item ? (Number(item.quantity) || 0) : 0;
                            if (!item || qty <= 0) return done();
                            db.run('UPDATE products SET stock = stock + ? WHERE id = ?', [qty, item.product_id], (stErr) => {
                                if (stErr) console.error('Erro ao devolver estoque do produto ' + item.product_id + ':', stErr);
                                done();
                            });
                        });
                    });
                }
            );
            return;
        }

        db.run('UPDATE store_orders SET status = ? WHERE id = ?', [newStatus, orderId], function(err2) {
            if (err2) {
                console.error('Erro ao atualizar estado do pedido:', err2);
                return res.status(500).json({ success: false, msg: 'Erro ao atualizar estado.' });
            }
            syncLinkedOrder(() => res.json({ success: true, msg: 'Status atualizado com sucesso!' }));
        });
    });
});

app.post('/api/store/orders/:id/confirm-delivery', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
    }
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ success: false, msg: 'ID de pedido inválido.' });
    }

    db.get(
        'SELECT id, status, linked_order_id FROM store_orders WHERE id = ? AND client_id = ?',
        [orderId, req.session.userId],
        (err, order) => {
            if (err) {
                console.error('Erro ao consultar pedido do cliente:', err);
                return res.status(500).json({ success: false, msg: 'Erro ao consultar pedido.' });
            }
            if (!order) return res.status(404).json({ success: false, msg: 'Pedido não encontrado.' });
            if (order.status === 'Entregue') {
                return res.json({ success: true, msg: 'Recebimento já confirmado.' });
            }
            if (order.status !== 'Enviado') {
                return res.status(400).json({ success: false, msg: 'Só é possível confirmar o recebimento de pedidos enviados.' });
            }

            db.run(
                "UPDATE store_orders SET status = 'Entregue' WHERE id = ? AND client_id = ? AND status = 'Enviado'",
                [orderId, req.session.userId],
                function(err2) {
                    if (err2) {
                        console.error('Erro ao confirmar entrega:', err2);
                        return res.status(500).json({ success: false, msg: 'Erro ao confirmar entrega.' });
                    }
                    if (this.changes === 0) {
                        return res.status(409).json({ success: false, msg: 'O status do pedido foi alterado. Atualize a página.' });
                    }
                    if (order.linked_order_id) {
                        db.run(
                            "UPDATE orders SET status = 'Entregue ao Destinatário' WHERE id = ?",
                            [order.linked_order_id],
                            (err3) => {
                                if (err3) console.error('Erro ao sincronizar encomenda vinculada:', err3);
                                res.json({ success: true, msg: 'Recebimento confirmado com sucesso!' });
                            }
                        );
                    } else {
                        res.json({ success: true, msg: 'Recebimento confirmado com sucesso!' });
                    }
                }
            );
        }
    );
});

// ==================================================================
// 🔔 2. FUNÇÃO MÁGICA PARA DISPARAR A NOTIFICAÇÃO NA TELA
// ==================================================================
async function enviarNotificacaoNaTela(userId, titulo, mensagem, linkDestino = '/dashboard-client.html') {
    db.get("SELECT push_subscription FROM users WHERE id = ?", [userId], async (err, user) => {
        // Se o cliente não ativou as notificações ou não achou o usuário, apenas ignora
        if (err || !user || !user.push_subscription) return;

        try {
            const subscription = JSON.parse(user.push_subscription);

            // Monta como a notificação vai aparecer na tela do cliente
            const payload = JSON.stringify({
                title: titulo,
                body: mensagem,
                url: linkDestino,
                icon: '/logo.png', // Aparece a logo da Mané Cargo na notificação
                badge: '/logo.png' // Ícone pequeno da barra de tarefas
            });

            // Dispara via Google/Apple direto pro celular!
            await webpush.sendNotification(subscription, payload);
            console.log(`🔔 Notificação de tela enviada com sucesso para o User ID: ${userId}`);

        } catch (error) {
            console.error(`❌ Erro ao enviar notificação para o User ID ${userId} (status ${error.statusCode || "?"}):`, error.message);

            // Se o erro for 410, significa que o cliente desinstalou o app ou bloqueou. Limpamos do banco.
            if (error.statusCode === 410 || error.statusCode === 404) {
                db.run("UPDATE users SET push_subscription = NULL WHERE id = ?", [userId]);
                console.log(`🗑️ Permissão de notificação removida (Cliente ID ${userId} bloqueou/revogou).`);
            }
        }
    });
}
// ==========================================
// ROTA TRATOR 2.0: CRIANDO A COLUNA DE LOTE
// ==========================================
app.get('/api/add-lote', (req, res) => {
    db.run("ALTER TABLE orders ADD COLUMN lote TEXT DEFAULT 'Sem Lote'", (err) => {
        if (err) return res.json({ status: "Erro", mensagem: err.message });
        res.json({ status: "Feito!", mensagem: "A coluna de Lote foi criada com sucesso nas encomendas." });
    });
});
// ==========================================
// ROTA TRATOR 3.0: CRIANDO A COLUNA DE LOTE NAS CAIXAS
// ==========================================
app.get('/api/add-lote-box', (req, res) => {
    db.run("ALTER TABLE boxes ADD COLUMN lote TEXT DEFAULT 'Sem Lote'", (err) => {
        if (err) return res.json({ status: "Erro", mensagem: err.message });
        res.json({ status: "Feito!", mensagem: "A coluna de Lote foi criada com sucesso nas CAIXAS (boxes)." });
    });
});
// ==========================================
// ROTA: APAGAR VÍDEO (BANCO E ARQUIVO FÍSICO)
// ==========================================
app.delete('/api/videos/:id', requireStaffApi, (req, res) => {
    const videoId = req.params.id;
    const fs = require('fs');
    const path = require('path');

    // 1. Primeiro, buscamos o nome do arquivo no banco
    db.get(`SELECT filename FROM videos WHERE id = ?`, [videoId], (err, row) => {
        if (err) {
            console.error("Erro ao buscar vídeo:", err);
            return res.status(500).json({ error: "Erro no banco de dados." });
        }

        if (!row) {
            return res.status(404).json({ error: "Vídeo não encontrado no banco." });
        }

        // 2. Apagamos o registro do banco de dados
        db.run(`DELETE FROM videos WHERE id = ?`, [videoId], function(err) {
            if (err) {
                console.error("Erro ao deletar vídeo do banco:", err);
                return res.status(500).json({ error: "Erro ao excluir do banco." });
            }

            // 3. Apagamos o arquivo de vídeo real da pasta
            const videoPath = path.join(videosFolder, row.filename);

            try {
                if (fs.existsSync(videoPath)) {
                    fs.unlinkSync(videoPath); // Deleta o arquivo
                }
            } catch (fsErr) {
                console.error("Erro ao apagar o arquivo de vídeo do HD:", fsErr);
                // Não paramos o processo aqui porque o banco já foi apagado
            }

            // 4. Avisamos o painel que deu tudo certo!
            res.json({ success: true, message: "Vídeo excluído com sucesso!" });
        });
    });
});
// ==============================================================
// ⏰ 🤖 AYLA: DESPERTADOR PROATIVO (COBRANÇA E AVISOS)
// ==============================================================
// O cron roda todo dia às 14:25
cron.schedule('25 14 * * *', async () => {
    console.log('⏰ Ayla acordou! Verificando faturas pendentes para avisar os clientes...');

    const sql = `
        SELECT i.id as invoice_id, i.amount, i.description,
               u.name, u.phone
        FROM invoices i
        JOIN users u ON i.client_id = u.id
        WHERE i.status = 'pending'
        AND u.phone IS NOT NULL AND u.phone != ''
        AND CAST(julianday('now', 'localtime') - julianday(i.created_at, 'localtime') AS INTEGER) % 5 = 0
        AND CAST(julianday('now', 'localtime') - julianday(i.created_at, 'localtime') AS INTEGER) > 0
    `;

    db.all(sql, [], async (err, faturasPendentes) => {
        if (err) return console.error('❌ Erro ao buscar faturas para a Ayla:', err);

        if (faturasPendentes.length === 0) {
            return console.log('💎 Ayla: Boa tarde! Nenhuma fatura pendente hoje. Pode relaxar, chefe!');
        }

        console.log(`💎 Ayla encontrou ${faturasPendentes.length} faturas pendentes. Iniciando processamento...`);

        for (const fatura of faturasPendentes) {
            try {
                const cleanPhone = normalizarTelefoneZap(fatura.phone);
                if (!cleanPhone) continue;

                const lembreteMsg = `Olá, *${fatura.name}*! Boa tarde! ☀️\n\nAqui é a Ayla da Mané Cargo!\nEstou passando para lembrar que sua fatura (*${fatura.description}*) no valor de *R$ ${fatura.amount.toFixed(2)}* está pendente no nosso sistema.\n\nAcesse o seu painel rapidinho para pagar e liberar sua encomenda:\n🔗 ${process.env.BASE_URL || 'https://manecargo.com'} — qualquer dúvida, é só me chamar aqui! 📦✈️`;

                console.log(`💎 Ayla enfileirando cobrança para: ${fatura.name} (${cleanPhone})`);
                enfileirarZapTexto(cleanPhone, lembreteMsg);

                // Pausa de 4 segundos entre as faturas para não sobrecarregar o banco ou a fila
                await new Promise(r => setTimeout(r, 4000));

            } catch (errorLoop) {
                console.error(`❌ Erro ao processar fatura ID ${fatura.invoice_id}:`, errorLoop.message);
            }
        }

        console.log('💎 Ayla: Terminei as cobranças de hoje! Se alguma ficou na fila por falta de internet, ela sairá assim que o Zap reconectar.');
    });
});

// ==============================================================
// 🚀 INICIANDO O SERVIDOR E O ZAP AUTOMATICAMENTE
// ==============================================================
const PORT = process.env.PORT || 3000;

require('./manecargo-store-api')(app, db);

app.listen(PORT, () => {
    console.log(`🚀 Servidor Mané Cargo rodando na porta ${PORT}`);

    // Liga o motor do Zap automaticamente 2 segundos após o servidor iniciar
    setTimeout(() => {
        ligarMotorDoZap();
    }, 2000);
});