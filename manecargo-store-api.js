const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

module.exports = function registerManeCargoStore(app, db) {
    const storeUploadDir = path.join(__dirname, 'public', 'uploads', 'products');
    const receiptUploadDir = path.join(__dirname, 'public', 'uploads', 'receipts');
    if (!fs.existsSync(storeUploadDir)) fs.mkdirSync(storeUploadDir, { recursive: true });
    if (!fs.existsSync(receiptUploadDir)) fs.mkdirSync(receiptUploadDir, { recursive: true });

    const productStorage = multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, storeUploadDir),
        filename: (_req, file, cb) => {
            const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
            cb(null, `prod_${Date.now()}_${Math.round(Math.random() * 1e6)}${ext}`);
        }
    });

    const receiptStorage = multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, receiptUploadDir),
        filename: (_req, file, cb) => {
            const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
            cb(null, `rec_store_${Date.now()}_${Math.round(Math.random() * 1e6)}${ext}`);
        }
    });

    const productUpload = multer({
        storage: productStorage,
        limits: { fileSize: 8 * 1024 * 1024 },
        fileFilter: (_req, file, cb) => {
            if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) return cb(null, true);
            cb(new Error('Formato de imagem inválido. Use JPG, PNG ou WEBP.'));
        }
    });

    const receiptUpload = multer({
        storage: receiptStorage,
        limits: { fileSize: 10 * 1024 * 1024 },
        fileFilter: (_req, file, cb) => {
            if (/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.mimetype)) return cb(null, true);
            cb(new Error('Envie uma foto (JPG/PNG/WEBP) ou PDF do comprovante.'));
        }
    });

    const dbGet = (sql, params = []) => new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
    const dbAll = (sql, params = []) => new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
    });
    const dbRun = (sql, params = []) => new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });

    // Migrações seguras (não destrutivas) para Multi-Moeda, Variantes, Idempotência e Antifraude
    db.serialize(() => {
        db.run("INSERT OR IGNORE INTO company_settings (key, value) VALUES ('rate_usd_brl', '5.65')");
        db.run("INSERT OR IGNORE INTO company_settings (key, value) VALUES ('iban_eur', '')");
        db.run("INSERT OR IGNORE INTO company_settings (key, value) VALUES ('usd_account', '')");

        db.run("ALTER TABLE products ADD COLUMN variants_json TEXT DEFAULT '[]'", () => {});
        db.run("ALTER TABLE cart ADD COLUMN selected_variant TEXT DEFAULT ''", () => {});
        db.run("ALTER TABLE store_order_items ADD COLUMN selected_variant TEXT DEFAULT ''", () => {});

        db.run("ALTER TABLE store_orders ADD COLUMN coupon_code TEXT", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN discount_brl REAL DEFAULT 0", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN total_usd REAL DEFAULT 0", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN fx_snapshot_json TEXT DEFAULT '{}'", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN idempotency_key TEXT", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN receipt_hash TEXT", () => {});
        db.run("ALTER TABLE store_orders ADD COLUMN paid_at DATETIME", () => {});
        db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_store_orders_idem ON store_orders(idempotency_key) WHERE idempotency_key IS NOT NULL", () => {});

        db.run(`CREATE TABLE IF NOT EXISTS store_coupons (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE NOT NULL,
            discount_percent REAL NOT NULL DEFAULT 10,
            min_order_brl REAL DEFAULT 0,
            max_uses INTEGER DEFAULT 100,
            used_count INTEGER DEFAULT 0,
            active INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`, () => {
            db.get("SELECT COUNT(*) as c FROM store_coupons", [], (_e, r) => {
                if (r && r.c === 0) {
                    db.run("INSERT OR IGNORE INTO store_coupons (code, discount_percent, min_order_brl, max_uses, active) VALUES ('BEMVINDO10', 10, 100, 500, 1)");
                }
            });
        });
    });

    async function getCompanyConfigMap() {
        const rows = await dbAll("SELECT key, value FROM company_settings");
        const map = {};
        rows.forEach(r => { map[r.key] = r.value; });
        return map;
    }

    function buildRates(cfg) {
        return {
            eur: Math.max(0.01, Number(cfg.rate_eur_brl || 6.15)),
            usd: Math.max(0.01, Number(cfg.rate_usd_brl || 5.65)),
            xof: Math.max(1, Number(cfg.rate_xof_brl || 105.0)),
            air_per_kg: Math.max(1, Number(cfg.air_freight_per_kg || 85.0)),
            sea_per_kg: Math.max(1, Number(cfg.sea_freight_per_kg || 38.0))
        };
    }

    const requireClientAuth = (req, res, next) => {
        if (!req.session || !req.session.userId) {
            return res.status(401).json({ success: false, msg: 'Faça login para continuar.' });
        }
        next();
    };

    const requireStaffAuth = (req, res, next) => {
        if (!req.session || !req.session.userId || !['admin', 'employee'].includes(req.session.role)) {
            return res.status(403).json({ success: false, msg: 'Acesso restrito à administração Mané Cargo.' });
        }
        next();
    };

    const requireAdminAuth = (req, res, next) => {
        if (!req.session || !req.session.userId || req.session.role !== 'admin') {
            return res.status(403).json({ success: false, msg: 'Acesso restrito ao administrador.' });
        }
        next();
    };

    // =========================================================================
    // 1. CONFIGURAÇÕES DA EMPRESA, CÂMBIO MULTI-MOEDA & CONTAS DE PAGAMENTO
    // =========================================================================
    app.get('/api/company/public', async (_req, res) => {
        try {
            const cfg = await getCompanyConfigMap();
            const rates = buildRates(cfg);
            res.json({
                success: true,
                company: {
                    company_name: cfg.company_name || 'Mané Cargo',
                    company_slogan: cfg.company_slogan || 'Global Logistics & Trade',
                    support_email: cfg.support_email || '',
                    support_whatsapp: cfg.support_whatsapp || '',
                    company_cnpj: cfg.company_cnpj || '',
                    origin_address: cfg.origin_address || '',
                    origin_city: cfg.origin_city || '',
                    origin_phone: cfg.origin_phone || '',
                    bissau_address: cfg.bissau_address || '',
                    bissau_neighborhood: cfg.bissau_neighborhood || '',
                    bissau_phone: cfg.bissau_phone || cfg.support_whatsapp || '',
                    origin_hub: cfg.origin_hub || 'Brasil / Europa',
                    destination_hub: cfg.destination_hub || 'Guiné-Bissau (Bissau)',
                    orange_money_number: cfg.orange_money_number || '',
                    mtn_momo_number: cfg.mtn_momo_number || '',
                    iban_eur: cfg.iban_eur || 'BE10 9671 7344 9504',
                    swift_bic: cfg.swift_bic || 'TRWIBEB1XXX',
                    eur_holder: cfg.eur_holder || 'BACAR MANE',
                    cora_bank_info: cfg.cora_bank_info || 'Banco 403 - Cora SCFI | Ag: 0001 | CC: 1086999-0 | CNPJ: 21.633.368/0001-67 | AGENCIA IBI BRAZIL | Pix: 957f2f76-de64-4771-b996-04495b873574',
            cora_pix_key: cfg.cora_pix_key || '957f2f76-de64-4771-b996-04495b873574',
            c6_bank_info: cfg.cora_bank_info || 'Banco 403 - Cora SCFI | Ag: 0001 | CC: 1086999-0 | CNPJ: 21.633.368/0001-67 | AGENCIA IBI BRAZIL | Pix: 957f2f76-de64-4771-b996-04495b873574',
                    usd_account: cfg.usd_account || '',
                    rate_eur_brl: rates.eur,
                    rate_usd_brl: rates.usd,
                    rate_xof_brl: rates.xof,
                    air_freight_per_kg: rates.air_per_kg,
                    sea_freight_per_kg: rates.sea_per_kg
                }
            });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao carregar dados da empresa.' });
        }
    });

    app.get('/api/store/payment-info', async (_req, res) => {
        try {
            const cfg = await getCompanyConfigMap();
            const rates = buildRates(cfg);
            res.json({
                success: true,
                cfg: {
                    pix_key: cfg.pix_key || '',
                    pix_holder: cfg.pix_holder || 'Mané Cargo Logística',
                    pix_city: cfg.pix_city || 'SAO PAULO',
                    orange_money_number: cfg.orange_money_number || '',
                    mtn_momo_number: cfg.mtn_momo_number || '',
                    iban_eur: cfg.iban_eur || 'BE10 9671 7344 9504',
                    swift_bic: cfg.swift_bic || 'TRWIBEB1XXX',
                    eur_holder: cfg.eur_holder || 'BACAR MANE',
                    cora_bank_info: cfg.cora_bank_info || 'Banco 403 - Cora SCFI | Ag: 0001 | CC: 1086999-0 | CNPJ: 21.633.368/0001-67 | AGENCIA IBI BRAZIL | Pix: 957f2f76-de64-4771-b996-04495b873574',
            cora_pix_key: cfg.cora_pix_key || '957f2f76-de64-4771-b996-04495b873574',
            c6_bank_info: cfg.cora_bank_info || 'Banco 403 - Cora SCFI | Ag: 0001 | CC: 1086999-0 | CNPJ: 21.633.368/0001-67 | AGENCIA IBI BRAZIL | Pix: 957f2f76-de64-4771-b996-04495b873574',
                    usd_account: cfg.usd_account || '',
                    support_whatsapp: cfg.support_whatsapp || cfg.admin_whatsapp || '',
                    mp_enabled: Boolean(process.env.MP_ACCESS_TOKEN || process.env.MERCADOPAGO_ACCESS_TOKEN),
                    rates
                }
            });
        } catch (err) {
            res.status(500).json({ success: false, cfg: {} });
        }
    });

    app.get('/api/admin/company-settings', requireStaffAuth, async (_req, res) => {
        try {
            const cfg = await getCompanyConfigMap();
            res.json({ success: true, settings: cfg });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao ler configurações.' });
        }
    });

    app.post('/api/admin/company-settings', requireAdminAuth, async (req, res) => {
        try {
            const allowedKeys = [
                'company_name', 'company_slogan', 'company_cnpj', 'origin_address', 'origin_city', 'origin_phone',
                'admin_whatsapp', 'bissau_address', 'bissau_neighborhood', 'bissau_phone', 'support_email', 'support_whatsapp',
                'origin_hub', 'destination_hub', 'pix_key', 'pix_holder', 'pix_city', 'cora_bank_info', 'cora_pix_key', 'cora_pix_holder', 'cora_pix_city',
                'orange_money_number', 'mtn_momo_number', 'iban_eur', 'usd_account',
                'rate_eur_brl', 'rate_usd_brl', 'rate_xof_brl',
                'air_freight_per_kg', 'sea_freight_per_kg'
            ];
            for (const key of allowedKeys) {
                if (req.body[key] !== undefined) {
                    await dbRun(
                        "INSERT INTO company_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        [key, String(req.body[key]).trim()]
                    );
                }
            }
            if (req.body.air_freight_per_kg !== undefined) {
                await dbRun("UPDATE settings SET value = ? WHERE key = 'price_per_kg'", [Number(req.body.air_freight_per_kg) || 85]);
            }
            res.json({ success: true, msg: 'Configurações e cotações multi-moeda salvas com sucesso!' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao salvar configurações.' });
        }
    });

    // Sincronizar cotações internacionais online (BRL <-> EUR, USD, XOF)
    app.post('/api/admin/company-settings/sync-fx', requireAdminAuth, async (_req, res) => {
        try {
            const resp = await fetch('https://open.er-api.com/v6/latest/BRL');
            const data = await resp.json();
            if (!data || data.result !== 'success' || !data.rates) {
                return res.status(502).json({ success: false, msg: 'Serviço de câmbio indisponível no momento.' });
            }
            const eurPerBrl = Number(data.rates.EUR || 0);
            const usdPerBrl = Number(data.rates.USD || 0);
            const xofPerBrl = Number(data.rates.XOF || 0);

            if (eurPerBrl > 0 && usdPerBrl > 0 && xofPerBrl > 0) {
                const rateEurBrl = Number((1 / eurPerBrl).toFixed(2));
                const rateUsdBrl = Number((1 / usdPerBrl).toFixed(2));
                const rateXofBrl = Number(xofPerBrl.toFixed(2));

                await dbRun("INSERT INTO company_settings (key, value) VALUES ('rate_eur_brl', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(rateEurBrl)]);
                await dbRun("INSERT INTO company_settings (key, value) VALUES ('rate_usd_brl', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(rateUsdBrl)]);
                await dbRun("INSERT INTO company_settings (key, value) VALUES ('rate_xof_brl', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(rateXofBrl)]);

                return res.json({
                    success: true,
                    rates: { rate_eur_brl: rateEurBrl, rate_usd_brl: rateUsdBrl, rate_xof_brl: rateXofBrl },
                    msg: `Câmbio atualizado: 1 EUR = R$ ${rateEurBrl} | 1 USD = R$ ${rateUsdBrl} | 1 BRL = ${rateXofBrl} XOF`
                });
            }
            res.status(400).json({ success: false, msg: 'Taxas inválidas recebidas.' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Falha ao consultar câmbio internacional.' });
        }
    });

    // =========================================================================
    // 2. VITRINE GLOBAL (PRODUTOS, VARIANTES, CATEGORIAS, BUSCA E AVALIAÇÕES)
    // =========================================================================
    app.get('/api/store/categories', async (_req, res) => {
        try {
            const rows = await dbAll(
                "SELECT category, COUNT(*) as total FROM products WHERE active = 1 GROUP BY category ORDER BY total DESC"
            );
            res.json({ success: true, categories: rows });
        } catch (err) {
            res.status(500).json({ success: false, categories: [] });
        }
    });

    app.get('/api/store/products', async (req, res) => {
        try {
            const { q, category, sort, featured, min_price, max_price } = req.query;
            const conditions = ['active = 1'];
            const params = [];

            if (q && String(q).trim()) {
                const term = `%${String(q).trim()}%`;
                conditions.push('(name LIKE ? OR description LIKE ? OR brand LIKE ? OR category LIKE ? OR sku LIKE ?)');
                params.push(term, term, term, term, term);
            }
            if (category && category !== 'Todos' && category !== 'ALL') {
                conditions.push('category = ?');
                params.push(category);
            }
            if (featured === '1') conditions.push('featured = 1');
            if (min_price) {
                conditions.push('price_brl >= ?');
                params.push(Number(min_price));
            }
            if (max_price) {
                conditions.push('price_brl <= ?');
                params.push(Number(max_price));
            }

            let orderBy = 'featured DESC, id DESC';
            if (sort === 'price_asc') orderBy = 'price_brl ASC';
            else if (sort === 'price_desc') orderBy = 'price_brl DESC';
            else if (sort === 'rating') orderBy = 'rating DESC, reviews_count DESC';
            else if (sort === 'newest') orderBy = 'id DESC';

            const products = await dbAll(
                `SELECT * FROM products WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy} LIMIT 150`,
                params
            );
            const cfg = await getCompanyConfigMap();
            res.json({
                success: true,
                products,
                rates: buildRates(cfg)
            });
        } catch (err) {
            console.error('Erro /api/store/products:', err);
            res.status(500).json({ success: false, msg: 'Erro ao listar produtos.' });
        }
    });

    app.get('/api/store/products/:id', async (req, res) => {
        try {
            const product = await dbGet("SELECT * FROM products WHERE id = ? AND active = 1", [req.params.id]);
            if (!product) return res.status(404).json({ success: false, msg: 'Produto não encontrado.' });

            const reviews = await dbAll(
                "SELECT * FROM product_reviews WHERE product_id = ? ORDER BY created_at DESC LIMIT 30",
                [product.id]
            );
            const related = await dbAll(
                "SELECT id, name, brand, price_brl, old_price_brl, weight_kg, image_url, rating, reviews_count, badge FROM products WHERE active = 1 AND category = ? AND id != ? LIMIT 4",
                [product.category, product.id]
            );
            res.json({ success: true, product, reviews, related });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao carregar detalhes do produto.' });
        }
    });

    app.post('/api/store/products/:id/review', requireClientAuth, async (req, res) => {
        try {
            const productId = Number(req.params.id);
            const rating = Math.min(5, Math.max(1, Number(req.body.rating || 5)));
            const title = String(req.body.title || '').trim().slice(0, 120);
            const comment = String(req.body.comment || '').trim().slice(0, 1000);
            if (!comment) return res.status(400).json({ success: false, msg: 'Escreva um comentário para avaliar.' });

            const user = await dbGet("SELECT name FROM users WHERE id = ?", [req.session.userId]);
            await dbRun(
                "INSERT INTO product_reviews (product_id, client_id, client_name, rating, title, comment) VALUES (?, ?, ?, ?, ?, ?)",
                [productId, req.session.userId, user?.name || 'Cliente Mané Cargo', rating, title, comment]
            );

            const stats = await dbGet(
                "SELECT COUNT(*) as total, AVG(rating) as media FROM product_reviews WHERE product_id = ?",
                [productId]
            );
            await dbRun(
                "UPDATE products SET rating = ?, reviews_count = ? WHERE id = ?",
                [Number((stats.media || 5).toFixed(1)), stats.total || 1, productId]
            );
            res.json({ success: true, msg: 'Avaliação publicada com sucesso!' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao registrar avaliação.' });
        }
    });

    // =========================================================================
    // 3. LISTA DE DESEJOS & CARRINHO MULTI-MOEDA COM FRETE INTERNACIONAL
    // =========================================================================
    app.get('/api/store/wishlist', requireClientAuth, async (req, res) => {
        try {
            const items = await dbAll(`
                SELECT w.id as wishlist_id, p.*
                FROM wishlist w
                JOIN products p ON p.id = w.product_id
                WHERE w.client_id = ? AND p.active = 1
                ORDER BY w.created_at DESC
            `, [req.session.userId]);
            res.json({ success: true, items });
        } catch (err) {
            res.status(500).json({ success: false, items: [] });
        }
    });

    app.post('/api/store/wishlist/toggle', requireClientAuth, async (req, res) => {
        try {
            const productId = Number(req.body.product_id);
            const existing = await dbGet(
                "SELECT id FROM wishlist WHERE client_id = ? AND product_id = ?",
                [req.session.userId, productId]
            );
            if (existing) {
                await dbRun("DELETE FROM wishlist WHERE id = ?", [existing.id]);
                return res.json({ success: true, saved: false });
            }
            await dbRun("INSERT INTO wishlist (client_id, product_id) VALUES (?, ?)", [req.session.userId, productId]);
            res.json({ success: true, saved: true });
        } catch (err) {
            res.status(500).json({ success: false });
        }
    });

    app.get('/api/store/cart', requireClientAuth, async (req, res) => {
        try {
            const items = await dbAll(`
                SELECT c.id as cart_id, c.quantity, c.selected_variant, p.id as product_id, p.sku, p.name, p.brand,
                       p.price_brl, p.old_price_brl, p.weight_kg, p.stock, p.image_url, p.category
                FROM cart c
                JOIN products p ON p.id = c.product_id
                WHERE c.client_id = ? AND p.active = 1
                ORDER BY c.added_at DESC
            `, [req.session.userId]);

            const cfg = await getCompanyConfigMap();
            const rates = buildRates(cfg);

            let subtotalBrl = 0;
            let totalWeight = 0;
            let totalQty = 0;

            items.forEach(item => {
                subtotalBrl += Number(item.price_brl || 0) * Number(item.quantity || 1);
                totalWeight += Number(item.weight_kg || 0.5) * Number(item.quantity || 1);
                totalQty += Number(item.quantity || 1);
            });

            const billableWeight = totalQty > 0 ? Math.max(0.5, Number(totalWeight.toFixed(2))) : 0;
            const airShippingBrl = Number((billableWeight * rates.air_per_kg).toFixed(2));
            const seaShippingBrl = Number((billableWeight * rates.sea_per_kg).toFixed(2));

            res.json({
                success: true,
                items,
                summary: {
                    total_items: totalQty,
                    total_weight_kg: Number(totalWeight.toFixed(2)),
                    subtotal_brl: Number(subtotalBrl.toFixed(2)),
                    air_shipping_brl: airShippingBrl,
                    sea_shipping_brl: seaShippingBrl,
                    rates
                }
            });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao carregar carrinho.' });
        }
    });

    app.post('/api/store/cart/add', requireClientAuth, async (req, res) => {
        try {
            const productId = Number(req.body.product_id);
            const qty = Math.max(1, Number(req.body.quantity || 1));
            const selectedVariant = String(req.body.selected_variant || '').trim().slice(0, 80);

            const product = await dbGet("SELECT id, stock FROM products WHERE id = ? AND active = 1", [productId]);
            if (!product) return res.status(404).json({ success: false, msg: 'Produto indisponível.' });
            if (product.stock < qty) return res.status(400).json({ success: false, msg: 'Estoque insuficiente para esta quantidade.' });

            const existing = await dbGet(
                "SELECT id, quantity FROM cart WHERE client_id = ? AND product_id = ? AND COALESCE(selected_variant, '') = ?",
                [req.session.userId, productId, selectedVariant]
            );
            if (existing) {
                const newQty = Math.min(product.stock, existing.quantity + qty);
                await dbRun("UPDATE cart SET quantity = ? WHERE id = ?", [newQty, existing.id]);
            } else {
                await dbRun(
                    "INSERT INTO cart (client_id, product_id, quantity, selected_variant) VALUES (?, ?, ?, ?)",
                    [req.session.userId, productId, qty, selectedVariant]
                );
            }
            res.json({ success: true, msg: 'Produto adicionado ao carrinho Mané Cargo!' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao adicionar ao carrinho.' });
        }
    });

    app.post('/api/store/cart/update', requireClientAuth, async (req, res) => {
        try {
            const cartId = Number(req.body.cart_id);
            const qty = Number(req.body.quantity || 0);
            if (qty <= 0) {
                await dbRun("DELETE FROM cart WHERE id = ? AND client_id = ?", [cartId, req.session.userId]);
            } else {
                await dbRun("UPDATE cart SET quantity = ? WHERE id = ? AND client_id = ?", [qty, cartId, req.session.userId]);
            }
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false });
        }
    });

    // =========================================================================
    // 4. CHECKOUT MULTI-MOEDA BLINDADO + COMPROVANTE ANTIFRAUDE + RASTREIO
    // =========================================================================
    app.post('/api/store/checkout', requireClientAuth, async (req, res) => {
        try {
            const {
                client_name,
                client_phone,
                delivery_address,
                destination_country = 'Guiné-Bissau',
                shipping_method = 'AIR_EXPRESS',
                currency_chosen = 'BRL',
                payment_method = 'PIX',
                notes = '',
                idempotency_key = ''
            } = req.body;

            const cleanIdem = String(idempotency_key || '').trim().slice(0, 80);
            if (cleanIdem) {
                const existingOrder = await dbGet(
                    "SELECT * FROM store_orders WHERE idempotency_key = ? AND client_id = ?",
                    [cleanIdem, req.session.userId]
                );
                if (existingOrder) {
                    return res.json({
                        success: true,
                        duplicated: true,
                        order_id: existingOrder.id,
                        tracking_code: existingOrder.tracking_code,
                        total_brl: existingOrder.total_brl,
                        total_eur: existingOrder.total_eur,
                        total_usd: existingOrder.total_usd,
                        total_cfa: existingOrder.total_cfa,
                        currency_chosen: existingOrder.currency_chosen,
                        shipping_cost_brl: existingOrder.shipping_cost_brl,
                        msg: 'Pedido já registrado com segurança!'
                    });
                }
            }

            const user = await dbGet("SELECT * FROM users WHERE id = ?", [req.session.userId]);
            const cartItems = await dbAll(`
                SELECT c.quantity, c.selected_variant, p.id as product_id, p.name, p.price_brl, p.weight_kg, p.stock, p.image_url
                FROM cart c
                JOIN products p ON p.id = c.product_id
                WHERE c.client_id = ? AND p.active = 1
            `, [req.session.userId]);

            if (!cartItems.length) {
                return res.status(400).json({ success: false, msg: 'Seu carrinho está vazio.' });
            }

            for (const item of cartItems) {
                if (item.stock < item.quantity) {
                    return res.status(400).json({ success: false, msg: `Estoque insuficiente para "${item.name}".` });
                }
            }

            const cfg = await getCompanyConfigMap();
            const rates = buildRates(cfg);
            const ratePerKg = shipping_method === 'SEA_CARGO' ? rates.sea_per_kg : rates.air_per_kg;
            const validCurrency = ['BRL', 'EUR', 'USD', 'XOF'].includes(String(currency_chosen).toUpperCase())
                ? String(currency_chosen).toUpperCase()
                : 'BRL';

            let subtotalBrl = 0;
            let totalWeight = 0;
            cartItems.forEach(it => {
                subtotalBrl += Number(it.price_brl) * Number(it.quantity);
                totalWeight += Number(it.weight_kg || 0.5) * Number(it.quantity);
            });

            let discountBrl = 0;
            const appliedCoupon = String(req.body.coupon_code || '').trim().toUpperCase();
            if (appliedCoupon) {
                const cpRow = await dbGet("SELECT * FROM store_coupons WHERE UPPER(code) = ? AND active = 1", [appliedCoupon]);
                if (cpRow && subtotalBrl >= Number(cpRow.min_order_brl || 0) && Number(cpRow.used_count || 0) < Number(cpRow.max_uses || 999999)) {
                    discountBrl = Number(((subtotalBrl * Number(cpRow.discount_percent)) / 100).toFixed(2));
                    await dbRun("UPDATE store_coupons SET used_count = used_count + 1 WHERE id = ?", [cpRow.id]);
                }
            }

            const billableWeight = Math.max(0.5, Number(totalWeight.toFixed(2)));
            const shippingCostBrl = Number((billableWeight * ratePerKg).toFixed(2));
            const totalBrl = Number((Math.max(0, subtotalBrl - discountBrl) + shippingCostBrl).toFixed(2));
            const totalEur = Number((totalBrl / rates.eur).toFixed(2));
            const totalUsd = Number((totalBrl / rates.usd).toFixed(2));
            const totalCfa = Math.round(totalBrl * rates.xof);

            const fxSnapshot = JSON.stringify({
                locked_at: new Date().toISOString(),
                currency_chosen: validCurrency,
                rate_eur_brl: rates.eur,
                rate_usd_brl: rates.usd,
                rate_xof_brl: rates.xof
            });

            const trackingCode = `MC-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 89)}`;
            const receiverName = (client_name || user?.name || '').trim();
            const receiverPhone = (client_phone || user?.phone || '').trim();
            const addressFinal = (delivery_address || `${destination_country} - Retirada Hub Mané Cargo`).trim();

            const orderRes = await dbRun(`
                INSERT INTO store_orders (
                    client_id, client_name, client_phone, delivery_address, destination_country,
                    shipping_method, shipping_cost_brl, total_weight_kg, total_brl, total_cfa, total_eur, total_usd,
                    currency_chosen, currency_used, payment_method, status, tracking_code, notes, coupon_code, discount_brl,
                    fx_snapshot_json, idempotency_key
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
            `, [
                req.session.userId, receiverName, receiverPhone, addressFinal, destination_country,
                shipping_method, shippingCostBrl, billableWeight, totalBrl, totalCfa, totalEur, totalUsd,
                validCurrency, validCurrency, payment_method, trackingCode, notes, appliedCoupon, discountBrl,
                fxSnapshot, cleanIdem || null
            ]);

            const storeOrderId = orderRes.lastID;
            const summaryList = [];

            for (const item of cartItems) {
                const variantLabel = item.selected_variant ? ` (${item.selected_variant})` : '';
                await dbRun(`
                    INSERT INTO store_order_items (order_id, product_id, product_name, image_url, quantity, price_brl, weight_kg, selected_variant)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                `, [storeOrderId, item.product_id, item.name, item.image_url, item.quantity, item.price_brl, item.weight_kg || 0.5, item.selected_variant || '']);

                await dbRun("UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?", [item.quantity, item.product_id]);
                summaryList.push(`${item.quantity}x ${item.name}${variantLabel}`);
            }

            const cargoDesc = `[LOJA #${storeOrderId}] ${summaryList.join(', ')} (${shipping_method === 'SEA_CARGO' ? 'Marítimo' : 'Aéreo Expresso'})`;
            const cargoRes = await dbRun(`
                INSERT INTO orders (code, client_id, description, weight, status, price, destino, lote)
                VALUES (?, ?, ?, ?, 'Aguardando Pagamento Loja', ?, ?, 'Loja Online')
            `, [trackingCode, req.session.userId, cargoDesc, billableWeight, totalBrl, destination_country]);

            await dbRun("UPDATE store_orders SET linked_order_id = ? WHERE id = ?", [cargoRes.lastID, storeOrderId]);
            await dbRun("DELETE FROM cart WHERE client_id = ?", [req.session.userId]);
            await dbRun(
                "INSERT INTO notifications (client_id, title, message) VALUES (?, ?, ?)",
                [req.session.userId, '🛍️ Pedido Mané Cargo Store Criado!', `Pedido #${storeOrderId} (${validCurrency}) registrado com rastreio ${trackingCode}.`]
            );

            res.json({
                success: true,
                order_id: storeOrderId,
                tracking_code: trackingCode,
                total_brl: totalBrl,
                total_eur: totalEur,
                total_usd: totalUsd,
                total_cfa: totalCfa,
                currency_chosen: validCurrency,
                shipping_cost_brl: shippingCostBrl,
                msg: 'Pedido realizado com sucesso!'
            });
        } catch (err) {
            console.error('Erro no checkout Mané Cargo:', err);
            res.status(500).json({ success: false, msg: 'Erro ao finalizar pedido na loja.' });
        }
    });

    // Upload direto de comprovante de pagamento com detecção antifraude SHA-256
    app.post('/api/store/orders/:id/upload-receipt', requireClientAuth, receiptUpload.single('receipt'), async (req, res) => {
        try {
            const orderId = Number(req.params.id);
            const order = await dbGet("SELECT * FROM store_orders WHERE id = ? AND client_id = ?", [orderId, req.session.userId]);
            if (!order) return res.status(404).json({ success: false, msg: 'Pedido não encontrado.' });
            if (!req.file) return res.status(400).json({ success: false, msg: 'Selecione o arquivo do comprovante.' });

            const fileBuffer = fs.readFileSync(req.file.path);
            const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

            const reused = await dbGet(
                "SELECT id FROM store_orders WHERE receipt_hash = ? AND id != ?",
                [fileHash, orderId]
            );
            if (reused) {
                fs.unlink(req.file.path, () => {});
                return res.status(400).json({
                    success: false,
                    msg: `Alerta de Segurança: Este comprovante já foi enviado anteriormente no Pedido #${reused.id}.`
                });
            }

            const receiptUrl = `/uploads/receipts/${req.file.filename}`;
            await dbRun(
                "UPDATE store_orders SET payment_receipt = ?, receipt_hash = ?, status = CASE WHEN status = 'pending' THEN 'Em Análise' ELSE status END WHERE id = ?",
                [receiptUrl, fileHash, orderId]
            );

            res.json({
                success: true,
                receipt_url: receiptUrl,
                msg: 'Comprovante enviado com sucesso! Nossa equipe financeira já foi notificada.'
            });
        } catch (err) {
            console.error('Erro upload comprovante loja:', err);
            res.status(500).json({ success: false, msg: 'Erro ao enviar comprovante.' });
        }
    });

    app.get('/api/store/my-orders', requireClientAuth, async (req, res) => {
        try {
            const orders = await dbAll(`
                SELECT so.*, o.status as cargo_status, o.lote as cargo_lote, o.proof_image as cargo_proof
                FROM store_orders so
                LEFT JOIN orders o ON o.id = so.linked_order_id
                WHERE so.client_id = ?
                ORDER BY so.created_at DESC
            `, [req.session.userId]);
            const items = await dbAll("SELECT * FROM store_order_items");
            const full = orders.map(o => ({
                ...o,
                items: items.filter(i => i.order_id === o.id)
            }));
            res.json({ success: true, orders: full });
        } catch (err) {
            res.status(500).json({ success: false, orders: [] });
        }
    });

    // =========================================================================
    // 5. GESTÃO ADMIN DA LOJA (CRUD DE PRODUTOS, VARIANTES + CATÁLOGO INICIAL)
    // =========================================================================
    app.get('/api/admin/store/products', requireStaffAuth, async (_req, res) => {
        try {
            const products = await dbAll("SELECT * FROM products ORDER BY id DESC");
            res.json({ success: true, products });
        } catch (err) {
            res.status(500).json({ success: false, products: [] });
        }
    });

    app.post('/api/admin/store/products', requireStaffAuth, productUpload.single('image'), async (req, res) => {
        try {
            const {
                name, brand, description, category, price_brl, old_price_brl,
                weight_kg, stock, badge, featured, image_url_text, variants_text
            } = req.body;

            if (!name || !price_brl) {
                return res.status(400).json({ success: false, msg: 'Nome e preço do produto são obrigatórios.' });
            }

            const imageUrl = req.file
                ? `/uploads/products/${req.file.filename}`
                : (image_url_text || '/logo.png');
            const sku = `MC-${Date.now().toString().slice(-6)}`;
            const variantsArr = String(variants_text || '')
                .split(',')
                .map(v => v.trim())
                .filter(Boolean);

            const result = await dbRun(`
                INSERT INTO products (sku, name, brand, description, category, price_brl, old_price_brl, weight_kg, stock, image_url, badge, variants_json, featured, active)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            `, [
                sku,
                String(name).trim(),
                String(brand || 'Mané Cargo Select').trim(),
                String(description || '').trim(),
                String(category || 'Geral').trim(),
                Number(price_brl) || 0,
                Number(old_price_brl) || 0,
                Math.max(0.1, Number(weight_kg) || 0.5),
                Math.max(0, Number(stock) || 0),
                imageUrl,
                String(badge || '').trim(),
                JSON.stringify(variantsArr),
                featured === '1' || featured === true ? 1 : 0
            ]);

            res.json({ success: true, id: result.lastID, msg: 'Produto publicado na Mané Cargo Store!' });
        } catch (err) {
            console.error('Erro ao criar produto:', err);
            res.status(500).json({ success: false, msg: 'Erro ao salvar produto.' });
        }
    });

    app.put('/api/admin/store/products/:id', requireStaffAuth, productUpload.single('image'), async (req, res) => {
        try {
            const id = Number(req.params.id);
            const current = await dbGet("SELECT * FROM products WHERE id = ?", [id]);
            if (!current) return res.status(404).json({ success: false, msg: 'Produto não encontrado.' });

            const imageUrl = req.file
                ? `/uploads/products/${req.file.filename}`
                : (req.body.image_url_text !== undefined ? req.body.image_url_text : current.image_url);

            let variantsJson = current.variants_json || '[]';
            if (req.body.variants_text !== undefined) {
                const arr = String(req.body.variants_text).split(',').map(v => v.trim()).filter(Boolean);
                variantsJson = JSON.stringify(arr);
            }

            await dbRun(`
                UPDATE products
                SET name = ?, brand = ?, description = ?, category = ?, price_brl = ?, old_price_brl = ?,
                    weight_kg = ?, stock = ?, image_url = ?, badge = ?, variants_json = ?, featured = ?, active = ?
                WHERE id = ?
            `, [
                req.body.name ?? current.name,
                req.body.brand ?? current.brand,
                req.body.description ?? current.description,
                req.body.category ?? current.category,
                req.body.price_brl !== undefined ? Number(req.body.price_brl) : current.price_brl,
                req.body.old_price_brl !== undefined ? Number(req.body.old_price_brl) : current.old_price_brl,
                req.body.weight_kg !== undefined ? Number(req.body.weight_kg) : current.weight_kg,
                req.body.stock !== undefined ? Number(req.body.stock) : current.stock,
                imageUrl,
                req.body.badge ?? current.badge,
                variantsJson,
                req.body.featured !== undefined ? (req.body.featured === '1' || req.body.featured === true ? 1 : 0) : current.featured,
                req.body.active !== undefined ? Number(req.body.active) : current.active,
                id
            ]);

            res.json({ success: true, msg: 'Produto atualizado com sucesso!' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao atualizar produto.' });
        }
    });

    app.delete('/api/admin/store/products/:id', requireStaffAuth, async (req, res) => {
        try {
            await dbRun("UPDATE products SET active = 0 WHERE id = ?", [req.params.id]);
            res.json({ success: true, msg: 'Produto removido da vitrine.' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao excluir produto.' });
        }
    });

    app.post('/api/admin/store/seed-demo', requireStaffAuth, async (_req, res) => {
        try {
            const demoProducts = [
                ['MC-SP001', 'Smartphone Galaxy A55 5G 256GB Dual SIM Desbloqueado', 'Samsung', 'Tela Super AMOLED 6.6", câmera tripla 50MP, bateria 5000mAh, desbloqueado para todas operadoras da Guiné-Bissau.', 'Eletrônicos', 1890.00, 2290.00, 0.45, 25, 'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?w=700&q=80', 'Mais Vendido', '["256GB / Azul Marinho","256GB / Preto","128GB / Lilás"]', 4.9, 128, 1],
                ['MC-NB002', 'Notebook Lenovo IdeaPad 15.6" Ryzen 7 16GB RAM 512GB SSD', 'Lenovo', 'Desempenho profissional para empresas, estudantes e escritórios com teclado internacional e carregador bivolt.', 'Informática', 3290.00, 3890.00, 2.10, 12, 'https://images.unsplash.com/photo-1496181133206-80ce9b88a853?w=700&q=80', 'Envio Aéreo VIP', '["16GB / 512GB Cinza","32GB / 1TB Prata"]', 4.8, 84, 1],
                ['MC-MD003', 'Kit Tênis Esportivo Running Pro + Mochila Executiva', 'Mané Cargo Select', 'Conforto para uso diário e viagens internacionais com acabamento impermeável.', 'Moda & Calçados', 389.00, 490.00, 1.35, 35, 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=700&q=80', 'Oferta do Dia', '["Tam 40 / Preto","Tam 41 / Vermelho","Tam 42 / Preto","Tam 43 / Azul"]', 4.7, 64, 1],
                ['MC-CS004', 'Kit Perfumaria & Hidratação Corporal Premium (4 Itens)', 'Natura / O Boticário', 'Fragrâncias originais do Brasil selecionadas para envio internacional protegido.', 'Beleza & Perfumes', 279.00, 340.00, 1.10, 40, 'https://images.unsplash.com/photo-1594035910387-fea47794261f?w=700&q=80', 'Escolha Mané Cargo', '["Fragrância Amadeirada","Fragrância Floral"]', 4.9, 51, 1],
                ['MC-HM005', 'Fritadeira Elétrica Air Fryer Digital Inox 5.5L', 'Mondial', 'Alta capacidade para toda a família, painel touch e cesto antiaderente.', 'Casa & Eletro', 459.00, 560.00, 4.80, 15, 'https://images.unsplash.com/photo-1626082927389-6cd097cdc6ec?w=700&q=80', 'Frete Marítimo Econômico', '["220V Inox","110V Preto"]', 4.8, 37, 0],
                ['MC-AL006', 'Caixa Atacado Café Torrado Especial Brasil (10 Pacotes 500g)', 'Café Selecionado', 'Caixa fechada de 5kg ideal para revenda ou consumo familiar em Bissau.', 'Alimentos & Atacado', 245.00, 295.00, 5.20, 50, 'https://images.unsplash.com/photo-1559056199-641a0ac8b55e?w=700&q=80', 'Atacado', '["Torra Média (10x500g)","Torra Forte (10x500g)"]', 5.0, 19, 0]
            ];

            for (const p of demoProducts) {
                await dbRun(`
                    INSERT OR IGNORE INTO products (sku, name, brand, description, category, price_brl, old_price_brl, weight_kg, stock, image_url, badge, variants_json, rating, reviews_count, featured, active)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                `, p);
            }
            res.json({ success: true, msg: 'Catálogo inicial sincronizado na Mané Cargo Store!' });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao criar produtos iniciais.' });
        }
    });

    // =========================================================================
    // 6. CUPONS DE DESCONTO, ESTATÍSTICAS MULTI-MOEDA E PROMOÇÃO RELÂMPAGO
    // =========================================================================
    app.post('/api/store/validate-coupon', async (req, res) => {
        try {
            const code = String(req.body.code || '').trim().toUpperCase();
            const subtotal = Number(req.body.subtotal_brl || 0);
            if (!code) return res.status(400).json({ success: false, msg: 'Digite um código de cupom.' });

            const cp = await dbGet("SELECT * FROM store_coupons WHERE UPPER(code) = ? AND active = 1", [code]);
            if (!cp) return res.status(404).json({ success: false, msg: 'Cupom inválido ou expirado.' });
            if (Number(cp.used_count || 0) >= Number(cp.max_uses || 999999)) {
                return res.status(400).json({ success: false, msg: 'Limite de uso deste cupom atingido.' });
            }
            if (subtotal < Number(cp.min_order_brl || 0)) {
                return res.status(400).json({ success: false, msg: `Pedido mínimo de R$ ${Number(cp.min_order_brl).toFixed(2)} para este cupom.` });
            }
            const discountBrl = Number(((subtotal * Number(cp.discount_percent)) / 100).toFixed(2));
            res.json({ success: true, code: cp.code, discount_percent: cp.discount_percent, discount_brl: discountBrl });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao validar cupom.' });
        }
    });

    app.get('/api/admin/store/coupons', requireStaffAuth, async (_req, res) => {
        try {
            const coupons = await dbAll("SELECT * FROM store_coupons ORDER BY id DESC");
            res.json({ success: true, coupons });
        } catch (err) {
            res.status(500).json({ success: false, coupons: [] });
        }
    });

    app.post('/api/admin/store/coupons', requireStaffAuth, async (req, res) => {
        try {
            const code = String(req.body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
            const discountPercent = Math.min(90, Math.max(1, Number(req.body.discount_percent) || 10));
            const minOrderBrl = Math.max(0, Number(req.body.min_order_brl) || 0);
            const maxUses = Math.max(1, Number(req.body.max_uses) || 100);
            if (!code) return res.status(400).json({ success: false, msg: 'Código do cupom inválido.' });

            await dbRun(
                "INSERT INTO store_coupons (code, discount_percent, min_order_brl, max_uses, active) VALUES (?, ?, ?, ?, 1)",
                [code, discountPercent, minOrderBrl, maxUses]
            );
            res.json({ success: true, msg: `Cupom ${code} (${discountPercent}% OFF) criado!` });
        } catch (err) {
            res.status(400).json({ success: false, msg: 'Já existe um cupom com este código.' });
        }
    });

    app.post('/api/admin/store/coupons/toggle', requireStaffAuth, async (req, res) => {
        try {
            await dbRun("UPDATE store_coupons SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?", [req.body.id]);
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false });
        }
    });

    app.delete('/api/admin/store/coupons/:id', requireStaffAuth, async (req, res) => {
        try {
            await dbRun("DELETE FROM store_coupons WHERE id = ?", [req.params.id]);
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false });
        }
    });

    app.get('/api/admin/store/stats', requireStaffAuth, async (_req, res) => {
        try {
            const kpis = await dbGet(`
                SELECT
                    COUNT(*) as total_orders,
                    SUM(CASE WHEN status NOT IN ('Cancelado', 'cancelled') THEN total_brl ELSE 0 END) as gross_brl,
                    SUM(CASE WHEN status NOT IN ('Cancelado', 'cancelled') THEN total_eur ELSE 0 END) as gross_eur,
                    SUM(CASE WHEN status NOT IN ('Cancelado', 'cancelled') THEN total_usd ELSE 0 END) as gross_usd,
                    SUM(CASE WHEN status NOT IN ('Cancelado', 'cancelled') THEN total_cfa ELSE 0 END) as gross_cfa,
                    SUM(CASE WHEN status IN ('pending', 'Em Análise') THEN 1 ELSE 0 END) as pending_orders
                FROM store_orders
            `);
            const topStock = await dbAll("SELECT id, name, category, stock, price_brl FROM products WHERE active = 1 ORDER BY stock DESC LIMIT 8");
            const lowStock = await dbAll("SELECT id, name, category, stock, price_brl FROM products WHERE active = 1 AND stock <= 5 ORDER BY stock ASC");
            res.json({ success: true, kpis: kpis || {}, topStock, lowStock });
        } catch (err) {
            res.status(500).json({ success: false, kpis: {}, topStock: [], lowStock: [] });
        }
    });

    app.post('/api/admin/store/flash-sale', requireStaffAuth, async (req, res) => {
        try {
            const productId = Number(req.body.product_id);
            const discountPercent = Math.min(80, Math.max(5, Number(req.body.discount_percent) || 15));
            const prod = productId
                ? await dbGet("SELECT * FROM products WHERE id = ?", [productId])
                : await dbGet("SELECT * FROM products WHERE active = 1 AND stock > 0 ORDER BY stock DESC LIMIT 1");
            if (!prod) return res.status(404).json({ success: false, msg: 'Nenhum produto disponível para promoção.' });

            const basePrice = Number(prod.old_price_brl) > Number(prod.price_brl) ? Number(prod.old_price_brl) : Number(prod.price_brl);
            const newPrice = Number((basePrice * (1 - discountPercent / 100)).toFixed(2));
            await dbRun(
                "UPDATE products SET old_price_brl = ?, price_brl = ?, badge = ?, featured = 1 WHERE id = ?",
                [basePrice, newPrice, `⚡ -${discountPercent}% RELÂMPAGO`, prod.id]
            );
            res.json({ success: true, product: { ...prod, old_price_brl: basePrice, price_brl: newPrice }, discount_percent: discountPercent });
        } catch (err) {
            res.status(500).json({ success: false, msg: 'Erro ao aplicar promoção relâmpago.' });
        }
    });

    // ==================================================================
    // ETAPA 2: ROTAS DE COMPATIBILIDADE (VITRINE CLIENTE, FATURAS E MORADAS)
    // ==================================================================
    db.serialize(() => {
        db.run("ALTER TABLE invoices ADD COLUMN receipt_url TEXT", () => {});
        db.run(`CREATE TABLE IF NOT EXISTS client_addresses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id INTEGER NOT NULL,
            label TEXT NOT NULL,
            recipient_name TEXT NOT NULL,
            phone TEXT,
            street TEXT NOT NULL,
            city TEXT,
            country TEXT,
            zip_code TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    });

    // 1. Vitrine de produtos para Painel Cliente e Painel VIP
    app.get('/api/loja/produtos-clientes', async (_req, res) => {
        try {
            const products = await dbAll(
                "SELECT * FROM products WHERE active = 1 ORDER BY featured DESC, id DESC"
            );
            res.json({ success: true, products: products || [] });
        } catch (err) {
            console.error('Erro em /api/loja/produtos-clientes:', err.message);
            res.status(500).json({ success: false, products: [], message: 'Erro ao carregar produtos.' });
        }
    });

    // 2. Upload de comprovante de fatura logística (Ecobank / Transferência)
    app.post('/api/invoices/:id/upload-receipt', requireClientAuth, receiptUpload.single('receipt'), async (req, res) => {
        try {
            const invoiceId = Number(req.params.id);
            if (!req.file) {
                return res.status(400).json({ success: false, message: 'Selecione o arquivo do comprovante.' });
            }

            const invoice = await dbGet(
                "SELECT id, client_id FROM invoices WHERE id = ? AND client_id = ?",
                [invoiceId, req.session.userId]
            );
            if (!invoice) {
                fs.unlink(req.file.path, () => {});
                return res.status(404).json({ success: false, message: 'Fatura não encontrada para esta conta.' });
            }

            const receiptPath = '/uploads/receipts/' + req.file.filename;
            await dbRun(
                "UPDATE invoices SET status = 'in_review', receipt_url = ? WHERE id = ?",
                [receiptPath, invoiceId]
            );

            res.json({
                success: true,
                receipt_url: receiptPath,
                message: 'Comprovante enviado com sucesso! Aguarde a conferência.'
            });
        } catch (err) {
            console.error('Erro em /api/invoices/:id/upload-receipt:', err.message);
            res.status(500).json({ success: false, message: 'Erro interno ao anexar comprovante.' });
        }
    });

    // 3. Listar moradas/endereços salvos do cliente
    app.get('/api/store/my-addresses', requireClientAuth, async (req, res) => {
        try {
            const addresses = await dbAll(
                "SELECT * FROM client_addresses WHERE client_id = ? ORDER BY id DESC",
                [req.session.userId]
            );
            res.json({ success: true, addresses: addresses || [] });
        } catch (err) {
            res.status(500).json({ success: false, addresses: [], message: 'Erro ao listar moradas.' });
        }
    });

    // 4. Salvar nova morada/endereço do cliente
    app.post('/api/store/save-address', requireClientAuth, async (req, res) => {
        try {
            const { label, recipient_name, phone, street, city, country, zip_code } = req.body || {};
            if (!label || !recipient_name || !street) {
                return res.status(400).json({ success: false, message: 'Título, destinatário e rua são obrigatórios.' });
            }

            const result = await dbRun(
                `INSERT INTO client_addresses (client_id, label, recipient_name, phone, street, city, country, zip_code)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    req.session.userId,
                    String(label).trim(),
                    String(recipient_name).trim(),
                    String(phone || '').trim(),
                    String(street).trim(),
                    String(city || '').trim(),
                    String(country || '').trim(),
                    String(zip_code || '').trim()
                ]
            );

            res.json({ success: true, id: result.lastID, message: 'Morada guardada com sucesso!' });
        } catch (err) {
            res.status(500).json({ success: false, message: 'Erro ao guardar morada.' });
        }
    });

    // 5. Eliminar morada/endereço salvo
    app.delete('/api/store/delete-address/:id', requireClientAuth, async (req, res) => {
        try {
            const addrId = Number(req.params.id);
            await dbRun(
                "DELETE FROM client_addresses WHERE id = ? AND client_id = ?",
                [addrId, req.session.userId]
            );
            res.json({ success: true, message: 'Morada removida.' });
        } catch (err) {
            res.status(500).json({ success: false, message: 'Erro ao remover morada.' });
        }
    });
};
