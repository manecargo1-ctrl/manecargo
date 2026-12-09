# Mané Cargo Platform v2.0 — ERP Logístico, E-commerce & Automação WhatsApp com IA

Plataforma web completa (PWA) desenvolvida em **Node.js + Express + SQLite/PostgreSQL** para operações de transporte internacional/local de cargas e encomendas, consolidação de caixas, faturamento automatizado, loja virtual multi-moeda e atendimento inteligente via WhatsApp.

---

## 1. Arquitetura e Módulos do Sistema

* **Backend Core (`server.js`) & Loja (`manecargo-store-api.js`):** 143 endpoints RESTful com autenticação de sessão, controle de acesso por perfil, rate-limiting e proteção XSS/Helmet.
* **4 Portais Web Responsivos + PWA (`public/`):**
  * **Portal Administrativo (`dashboard-admin.html`):** Gestão de clientes, funcionários, lotes/embarques (`shipments`), caixas consolidadas (`boxes`), pacotes (`orders`), faturas, despesas, relatórios financeiros com exportação **Smart Excel** e configurações da loja.
  * **Portal Operacional / Funcionário (`dashboard-employee.html`):** Recebimento de encomendas com foto, pesagem, geração de etiquetas e recibos térmicos PDF, leitura e baixa de entregas.
  * **Portal do Cliente (`dashboard-client.html`):** Rastreamento de cargas, visualização de faturas, envio de comprovantes bancários, agendamento de atendimento/retirada em slots de 15 minutos e acesso à loja.
  * **Portal Cliente VIP (`dashboard-vip.html`):** Experiência dedicada para clientes recorrentes com vitrine exclusiva e benefícios.
  * **Loja Virtual Multi-Moeda (`store.html`):** Catálogo com categorias, busca, carrinho, lista de desejos, cupons de desconto, avaliações, câmbio automático (BRL / EUR / USD / XOF-FCFA) e checkout integrado.
* **Automação WhatsApp & IA Cici (`motor-zap/` + `public/cici.js`):**
  * Assistente virtual integrada com **Google Gemini** para atendimento e consultas.
  * Fila de disparos automáticos de status de encomendas e cobranças (`zap_queue`).
  * Conciliação assistida de comprovantes bancários e notificações **Web Push**.
* **Segurança & Biometria:** Login tradicional com hash `bcrypt` + autenticação biométrica **WebAuthn** (impressão digital / FaceID).

---

## 2. Banco de Dados (22 Tabelas Estruturadas)

O sistema opera com SQLite em modo **WAL** de alta concorrência (`manecargo_v1.db`) e suporte a PostgreSQL:

* **Operação Logística:** `shipments`, `boxes`, `orders`, `availability`, `appointments`, `videos`
* **Financeiro & Cobrança:** `invoices`, `expenses`, `company_settings`, `settings`
* **E-commerce:** `products`, `product_reviews`, `store_coupons`, `store_orders`, `store_order_items`, `cart`, `wishlist`, `client_addresses`
* **Usuários, Auditoria & Mensageria:** `users`, `notifications`, `zap_queue`, `access_logs`, `system_logs`

---

## 3. Instalação Rápida (Local ou Servidor VPS)

### Pré-requisitos
* **Node.js 20+** instalado
* **NPM**

### Passo a Passo
1. Instale as dependências:
   ```bash
   npm install
   ```
2. Crie o arquivo `.env` a partir do modelo:
   ```bash
   cp .env.example .env
   ```
3. Edite o `.env` definindo `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` e suas chaves de API (`GEMINI_API_KEY`, `VAPID_*`, `CORA_*`).
4. *(Opcional — Iniciar do zero sem dados de demonstração)* Substitua o banco pela versão limpa de fábrica:
   ```bash
   cp database/manecargo_factory_clean.db manecargo_v1.db
   ```
5. Inicie o servidor:
   ```bash
   npm start
   ```
6. Acesse no navegador: `http://localhost:3000` (ou o domínio configurado com Nginx + SSL).

---

## 4. Estrutura de Pastas

```text
ManeCargo/
├── server.js                  # Servidor principal, autenticação, logística, financeiro e IA
├── database.js                # Inicialização de schema, índices e seed seguro do admin
├── manecargo-store-api.js     # API completa da loja virtual, multi-moeda e checkout
├── public/                    # Frontend PWA (dashboards admin, client, vip, employee e store)
├── motor-zap/                 # Módulo de integração WhatsApp Web
├── database/                  # Banco de dados limpo de fábrica (manecargo_factory_clean.db)
├── scripts/maintenance/       # Utilitários administrativos de banco e diagnóstico
├── .env.example               # Modelo de variáveis de ambiente
└── package.json               # Dependências e scripts de execução
```
