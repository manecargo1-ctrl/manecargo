require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

// ==================================================================
// 1. CONFIGURAÇÃO DO DISCO PERMANENTE (RENDER / LOCAL) - MANÉ CARGO
// ==================================================================
const dataFolder = fs.existsSync('/data') ? '/data' : __dirname;
const dbPath = path.join(dataFolder, 'manecargo_v1.db');

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('❌ [MANÉ CARGO DB] Erro ao conectar ao SQLite:', err.message);
    } else {
        console.log(`✅ [MANÉ CARGO DB] Conectado com sucesso em: ${dbPath}`);
    }
});

// 🔒 BLINDAGEM DE CONCORRÊNCIA E ALTA PERFORMANCE
db.configure("busyTimeout", 20000);

function addColumn(table, column, definition) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`, () => {});
}

// ==================================================================
// 2. ESTRUTURA COMPLETA DO BANCO (LOGÍSTICA + LOJA ESTILO AMAZON)
// ==================================================================
db.serialize(() => {
    console.log("🔄 [MANÉ CARGO] Sincronizando schema e índices de alta velocidade...");

    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA cache_size = -64000");
    db.run("PRAGMA temp_store = MEMORY");
    db.run("PRAGMA mmap_size = 268435456");

    // --- USUÁRIOS & SEGURANÇA ---
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT DEFAULT 'client',
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        country TEXT DEFAULT 'Guiné-Bissau',
        document TEXT,
        password TEXT NOT NULL,
        profile_pic TEXT DEFAULT 'default.png',
        active INTEGER DEFAULT 1,
        push_subscription TEXT,
        webauthn_id TEXT,
        webauthn_public_key TEXT,
        webauthn_counter INTEGER DEFAULT 0,
        express_points INTEGER DEFAULT 0,
        passport_stamps TEXT DEFAULT '',
        failed_attempts INTEGER DEFAULT 0,
        locked_until DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // --- CONFIGURAÇÕES DINÂMICAS DA EMPRESA ---
    db.run(`CREATE TABLE IF NOT EXISTS company_settings (
        key TEXT PRIMARY KEY,
        value TEXT
    )`);

    const defaultCompanySettings = [
                ['company_cnpj', ''],
        ['origin_address', ''],
        ['origin_city', ''],
        ['origin_phone', ''],
        ['admin_whatsapp', ''],
        ['bissau_address', ''],
        ['bissau_neighborhood', ''],
        ['bissau_phone', ''],
        ['company_name', 'Mané Cargo'],
        ['company_slogan', 'Global Logistics & Trade'],
        ['support_email', ''],
        ['support_whatsapp', ''],
        ['origin_hub', ''],
        ['destination_hub', ''],
        ['pix_key', ''],
        ['pix_holder', 'Mané Cargo Logística'],
        ['pix_city', 'SAO PAULO'],
        ['orange_money_number', ''],
        ['mtn_momo_number', ''],
        ['rate_eur_brl', '6.15'],
        ['rate_xof_brl', '105.00'],
        ['air_freight_per_kg', '85.00'],
        ['sea_freight_per_kg', '38.00']
    ];
    defaultCompanySettings.forEach(([k, v]) => {
        db.run("INSERT OR IGNORE INTO company_settings (key, value) VALUES (?, ?)", [k, v]);
    });

    db.run("CREATE TABLE IF NOT EXISTS settings (key TEXT UNIQUE, value REAL)");
    db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('price_per_kg', 85.00)");

    // --- FILA WHATSAPP & LOGS ---
    db.run(`CREATE TABLE IF NOT EXISTS zap_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        numero TEXT,
        tipo TEXT,
        conteudo TEXT,
        opcoes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS access_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_input TEXT,
        status TEXT,
        reason TEXT,
        device TEXT,
        ip_address TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS system_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_name TEXT,
        action TEXT,
        details TEXT,
        ip_address TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // --- LOGÍSTICA: ENCOMENDAS, EMBARQUES, CAIXAS E FATURAS ---
    db.run(`CREATE TABLE IF NOT EXISTS shipments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE,
        type TEXT,
        status TEXT,
        departure_date DATE,
        arrival_forecast DATE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE,
        client_id INTEGER,
        description TEXT,
        weight REAL,
        status TEXT,
        price REAL DEFAULT 0,
        delivery_proof TEXT,
        proof_image TEXT,
        delivery_location TEXT,
        destino TEXT DEFAULT 'Guiné-Bissau',
        lote TEXT DEFAULT 'Sem Lote',
        label_printed INTEGER DEFAULT 0,
        deleted INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS boxes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        order_id INTEGER,
        box_code TEXT,
        products TEXT,
        amount REAL,
        shipment_id INTEGER,
        label_printed INTEGER DEFAULT 0,
        volumes INTEGER DEFAULT 1,
        deleted INTEGER DEFAULT 0,
        receiver_name TEXT,
        receiver_doc TEXT,
        gross_weight REAL DEFAULT 0,
        lote TEXT DEFAULT 'Sem Lote',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id),
        FOREIGN KEY(order_id) REFERENCES orders(id),
        FOREIGN KEY(shipment_id) REFERENCES shipments(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        box_id INTEGER,
        amount REAL,
        description TEXT,
        status TEXT DEFAULT 'pending',
        mp_payment_id TEXT,
        transaction_id TEXT,
        nf_amount REAL DEFAULT 0,
        freight_amount REAL DEFAULT 0,
        qr_code TEXT,
        qr_code_base64 TEXT,
        payment_link TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id),
        FOREIGN KEY(box_id) REFERENCES boxes(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        description TEXT,
        category TEXT,
        amount REAL,
        date DATE DEFAULT CURRENT_DATE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        title TEXT,
        message TEXT,
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS availability (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT,
        start_time TEXT,
        end_time TEXT,
        max_slots INTEGER,
        lote TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS appointments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        availability_id INTEGER,
        client_id INTEGER,
        time_slot TEXT,
        status TEXT DEFAULT 'Pendente',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(availability_id) REFERENCES availability(id),
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS videos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        order_code TEXT,
        filename TEXT,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    // --- LOJA INTEGRADA ESTILO AMAZON (MANÉ CARGO STORE) ---
    db.run(`CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT UNIQUE,
        name TEXT NOT NULL,
        brand TEXT DEFAULT 'Mané Cargo Select',
        description TEXT,
        category TEXT DEFAULT 'Geral',
        price_brl REAL DEFAULT 0,
        old_price_brl REAL DEFAULT 0,
        weight_kg REAL DEFAULT 0.5,
        stock INTEGER DEFAULT 0,
        image_url TEXT,
        gallery_json TEXT DEFAULT '[]',
        specs_json TEXT DEFAULT '{}',
        badge TEXT DEFAULT '',
        rating REAL DEFAULT 5.0,
        reviews_count INTEGER DEFAULT 0,
        featured INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS product_reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        client_id INTEGER NOT NULL,
        client_name TEXT,
        rating INTEGER DEFAULT 5,
        title TEXT,
        comment TEXT,
        verified_purchase INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE,
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS wishlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, product_id),
        FOREIGN KEY(client_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS cart (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        quantity INTEGER DEFAULT 1,
        added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS store_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        client_name TEXT,
        client_phone TEXT,
        delivery_address TEXT,
        destination_country TEXT DEFAULT 'Guiné-Bissau',
        shipping_method TEXT DEFAULT 'AIR_EXPRESS',
        shipping_cost_brl REAL DEFAULT 0,
        total_weight_kg REAL DEFAULT 0,
        total_brl REAL DEFAULT 0,
        total_cfa REAL DEFAULT 0,
        total_eur REAL DEFAULT 0,
        currency_chosen TEXT DEFAULT 'BRL',
        currency_used TEXT DEFAULT 'BRL',
        payment_method TEXT DEFAULT 'PIX',
        status TEXT DEFAULT 'pending',
        payment_receipt TEXT,
        tracking_code TEXT,
        linked_order_id INTEGER,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES users(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS store_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        product_id INTEGER,
        product_name TEXT,
        image_url TEXT,
        quantity INTEGER DEFAULT 1,
        price_brl REAL DEFAULT 0,
        weight_kg REAL DEFAULT 0.5,
        FOREIGN KEY(order_id) REFERENCES store_orders(id) ON DELETE CASCADE,
        FOREIGN KEY(product_id) REFERENCES products(id)
    )`);

    // --- ÍNDICES DE PERFORMANCE ---
    db.run("CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)");
    db.run("CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)");
    db.run("CREATE INDEX IF NOT EXISTS idx_orders_deleted_id ON orders(deleted, id DESC)");
    db.run("CREATE INDEX IF NOT EXISTS idx_orders_client_id ON orders(client_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(code)");
    db.run("CREATE INDEX IF NOT EXISTS idx_boxes_order_id ON boxes(order_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_boxes_client_id ON boxes(client_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_invoices_box_id ON invoices(box_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_invoices_client_id ON invoices(client_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_videos_client_id ON videos(client_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_products_active_cat ON products(active, category)");
    db.run("CREATE INDEX IF NOT EXISTS idx_cart_client ON cart(client_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_store_orders_client ON store_orders(client_id, created_at DESC)");

    // =======================================================
    // 3. CRIAÇÃO SEGURA DO ADMINISTRADOR INICIAL (VIA .ENV)
    // =======================================================
    const adminEmail = (process.env.ADMIN_EMAIL || 'manecargo@gmail.com').trim().toLowerCase();
    const adminName = (process.env.ADMIN_NAME || 'Administrador Mané Cargo').trim();
    const adminPass = process.env.ADMIN_PASSWORD || process.env.PASS_ADMIN;

    if (adminPass) {
        db.get("SELECT id FROM users WHERE email = ?", [adminEmail], (err, row) => {
            if (!row) {
                const hash = bcrypt.hashSync(adminPass, 12);
                db.run(
                    `INSERT INTO users (role, name, email, password, country, active) VALUES ('admin', ?, ?, ?, 'Guiné-Bissau', 1)`,
                    [adminName, adminEmail, hash],
                    () => console.log(`🛡️ [MANÉ CARGO] Conta Admin inicial criada: ${adminEmail}`)
                );
            }
        });
    } else {
        console.warn("⚠️ [MANÉ CARGO] Defina ADMIN_EMAIL e ADMIN_PASSWORD no arquivo .env para criar o acesso administrativo.");
    }
});

module.exports = db;