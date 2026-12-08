(function () {
  let cachedAdminProducts = [];

  function injectAdminStoreUI() {
    if (document.getElementById('mcAdminHubModal')) return;

    const bar = document.createElement('div');
    bar.className = 'mc-floating-bar';
    bar.innerHTML = `
      <button class="mc-pill-btn gold" onclick="mcOpenAdminHub('products')">
        <i class="fa-solid fa-store"></i> Gerenciar Loja Mané Cargo
      </button>
      <button class="mc-pill-btn" onclick="mcOpenAdminHub('company')">
        <i class="fa-solid fa-coins"></i> Câmbio Multi-Moeda & Contas
      </button>
      <a href="/store.html" target="_blank" class="mc-pill-btn">
        <i class="fa-solid fa-up-right-from-square"></i> Ver Vitrine
      </a>
    `;
    document.body.appendChild(bar);

    const modal = document.createElement('div');
    modal.id = 'mcAdminHubModal';
    modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(6,15,28,0.84);z-index:10050;overflow-y:auto;padding:20px;';
    modal.innerHTML = `
      <div style="max-width:1120px;margin:16px auto;background:#fff;border-radius:16px;overflow:hidden;border:2px solid #C59B27;box-shadow:0 25px 60px rgba(0,0,0,0.5);">
        <div style="background:#0B192C;color:#fff;padding:16px 22px;display:flex;justify-content:space-between;align-items:center;">
          <div style="display:flex;align-items:center;gap:12px;">
            <img src="/logo.png" style="height:40px;width:40px;background:#fff;border-radius:8px;padding:2px;" />
            <div>
              <strong style="color:#E2BE53;font-size:17px;">MANÉ CARGO — Central Comercial Global & Multi-Moeda</strong>
              <div style="font-size:12px;color:#CBD5E1;">Catálogo, Variantes, Pedidos, Auditoria de Comprovantes, Cupons & Câmbio (BRL • EUR • USD • XOF)</div>
            </div>
          </div>
          <button onclick="document.getElementById('mcAdminHubModal').style.display='none'" style="background:none;border:none;color:#fff;font-size:26px;cursor:pointer;">&times;</button>
        </div>

        <div id="mcKpiStrip" style="background:#F8FAFC;padding:12px 22px;border-bottom:1px solid #E2E8F0;display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;"></div>

        <div style="background:#132844;padding:10px 22px;display:flex;gap:10px;flex-wrap:wrap;">
          <button onclick="mcSwitchTab('products')" style="padding:8px 14px;border-radius:8px;border:1px solid #C59B27;background:#C59B27;color:#0B192C;font-weight:800;cursor:pointer;">📦 Produtos & Variantes</button>
          <button onclick="mcSwitchTab('orders')" style="padding:8px 14px;border-radius:8px;border:1px solid #C59B27;background:#0B192C;color:#E2BE53;font-weight:700;cursor:pointer;">🛍️ Pedidos & Comprovantes</button>
          <button onclick="mcSwitchTab('coupons')" style="padding:8px 14px;border-radius:8px;border:1px solid #C59B27;background:#0B192C;color:#E2BE53;font-weight:700;cursor:pointer;">🎟️ Cupons & Promoções</button>
          <button onclick="mcSwitchTab('company')" style="padding:8px 14px;border-radius:8px;border:1px solid #C59B27;background:#0B192C;color:#E2BE53;font-weight:700;cursor:pointer;">💱 Câmbio, Contas & Tarifas</button>
        </div>

        <div id="mcTabProducts" style="padding:20px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
            <h3 style="color:#0B192C;margin:0;" id="mcProductFormTitle">Cadastrar Novo Produto</h3>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" onclick="mcResetProductForm()" style="padding:8px 12px;border-radius:8px;border:1px solid #CBD5E1;background:#fff;font-weight:700;cursor:pointer;">Novo / Limpar</button>
              <button type="button" onclick="mcSeedDemo()" style="padding:8px 14px;border-radius:8px;border:none;background:#059669;color:#fff;font-weight:700;cursor:pointer;">⚡ Popular Catálogo Inicial</button>
            </div>
          </div>
          <form id="mcNewProductForm" onsubmit="mcSaveProduct(event)" style="background:#F8FAFC;padding:14px;border-radius:12px;border:1px solid #CBD5E1;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:18px;">
            <input type="hidden" name="edit_id" id="mcEditProdId" value="" />
            <input name="name" placeholder="Nome do Produto *" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="brand" placeholder="Marca (ex: Samsung)" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="category" placeholder="Categoria (ex: Eletrônicos)" value="Eletrônicos" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="price_brl" type="number" step="0.01" placeholder="Preço Base BRL (R$) *" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="old_price_brl" type="number" step="0.01" placeholder="Preço Antigo (opcional)" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="weight_kg" type="number" step="0.01" placeholder="Peso (kg) *" value="0.50" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="stock" type="number" placeholder="Estoque *" value="10" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="badge" placeholder="Selo (ex: Mais Vendido)" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="variants_text" placeholder="Variantes (ex: Preto, Azul, 256GB)" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="image" type="file" accept="image/*" style="padding:6px;border-radius:6px;border:1px solid #CBD5E1;background:#fff;" />
            <input name="description" placeholder="Descrição detalhada do produto" style="grid-column:1/-1;padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <button type="submit" id="mcBtnSubmitProd" style="grid-column:1/-1;padding:10px;border:none;border-radius:8px;background:#0B192C;color:#E2BE53;font-weight:800;cursor:pointer;">+ Publicar Produto na Vitrine</button>
          </form>
          <div id="mcProductsList"></div>
        </div>

        <div id="mcTabOrders" style="padding:20px;display:none;">
          <h3 style="color:#0B192C;margin-bottom:12px;">Pedidos Recebidos & Auditoria Financeira</h3>
          <div id="mcStoreOrdersList"></div>
        </div>

        <div id="mcTabCoupons" style="padding:20px;display:none;">
          <h3 style="color:#0B192C;margin-bottom:12px;">Cupons de Desconto & Promoção Relâmpago</h3>
          <form onsubmit="mcCreateCoupon(event)" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;background:#F8FAFC;padding:14px;border-radius:12px;border:1px solid #CBD5E1;margin-bottom:16px;">
            <input name="code" placeholder="Código (ex: BISSAU15)" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;text-transform:uppercase;" />
            <input name="discount_percent" type="number" min="1" max="90" placeholder="Desconto % (ex: 15)" required style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="min_order_brl" type="number" step="0.01" placeholder="Pedido Mínimo R$" value="0" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <input name="max_uses" type="number" placeholder="Limite de Usos" value="200" style="padding:8px;border-radius:6px;border:1px solid #CBD5E1;" />
            <button type="submit" style="padding:9px;border:none;border-radius:8px;background:#0B192C;color:#E2BE53;font-weight:800;cursor:pointer;">+ Criar Cupom</button>
          </form>
          <div id="mcCouponsList"></div>
        </div>

        <div id="mcTabCompany" style="padding:20px;display:none;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <h3 style="color:#0B192C;margin:0;">Configurações Multi-Moeda, Contas Globais & Tarifas</h3>
            <button type="button" onclick="mcSyncFxRates()" style="padding:8px 14px;border-radius:8px;border:none;background:#0284C7;color:#fff;font-weight:800;cursor:pointer;">🌐 Atualizar Câmbio Internacional Online</button>
          </div>
          <form id="mcCompanyForm" onsubmit="mcSaveCompanySettings(event)" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;">
            <div><label style="font-size:12px;font-weight:700;">Nome da Empresa</label><input name="company_name" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">WhatsApp Atendimento</label><input name="support_whatsapp" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">E-mail Oficial</label><input name="support_email" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Hub de Origem</label><input name="origin_hub" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Hub de Destino</label><input name="destination_hub" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Chave PIX Oficial (Brasil)</label><input name="pix_key" placeholder="CNPJ, E-mail ou Celular" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Titular Conta PIX</label><input name="pix_holder" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Cidade Titular PIX</label><input name="pix_city" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Número Orange Money (+245)</label><input name="orange_money_number" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Número MTN MoMo</label><input name="mtn_momo_number" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">IBAN / Conta Europa (EUR)</label><input name="iban_eur" placeholder="PT50 / FR76 / SWIFT..." style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Conta Internacional (USD)</label><input name="usd_account" placeholder="Routing / Account / Zelle / Wise" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Frete Aéreo (R$ / kg)</label><input name="air_freight_per_kg" type="number" step="0.01" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Frete Marítimo (R$ / kg)</label><input name="sea_freight_per_kg" type="number" step="0.01" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Cotação 1 EUR em BRL</label><input name="rate_eur_brl" type="number" step="0.01" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Cotação 1 USD em BRL</label><input name="rate_usd_brl" type="number" step="0.01" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <div><label style="font-size:12px;font-weight:700;">Cotação 1 BRL em XOF (CFA)</label><input name="rate_xof_brl" type="number" step="0.01" style="width:100%;padding:8px;border:1px solid #CBD5E1;border-radius:6px;" /></div>
            <button type="submit" style="grid-column:1/-1;padding:12px;border:none;border-radius:8px;background:linear-gradient(135deg,#C59B27,#9E7B1A);color:#0B192C;font-weight:800;cursor:pointer;">💾 Salvar Configurações Multi-Moeda & Contas</button>
          </form>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  }

  window.mcLoadStoreKpis = async function () {
    try {
      const res = await fetch('/api/admin/store/stats').then(r => r.json());
      if (!res.success) return;
      const k = res.kpis || {};
      document.getElementById('mcKpiStrip').innerHTML = `
        <div style="background:#fff;padding:10px 14px;border-radius:10px;border:1px solid #E2E8F0;">
          <small style="color:#64748B;font-weight:700;">RECEITA BRUTA (BRL / EUR)</small>
          <div style="font-size:16px;font-weight:900;color:#0B192C;">R$ ${Number(k.gross_brl || 0).toFixed(2)} • € ${Number(k.gross_eur || 0).toFixed(2)}</div>
        </div>
        <div style="background:#fff;padding:10px 14px;border-radius:10px;border:1px solid #E2E8F0;">
          <small style="color:#64748B;font-weight:700;">EQUIVALENTE (USD / XOF)</small>
          <div style="font-size:16px;font-weight:900;color:#0284C7;">US$ ${Number(k.gross_usd || 0).toFixed(2)} • ${Math.round(Number(k.gross_cfa || 0)).toLocaleString('pt-PT')} XOF</div>
        </div>
        <div style="background:#fff;padding:10px 14px;border-radius:10px;border:1px solid #E2E8F0;">
          <small style="color:#64748B;font-weight:700;">TOTAL DE PEDIDOS</small>
          <div style="font-size:16px;font-weight:900;color:#059669;">${k.total_orders || 0} pedido(s)</div>
        </div>
        <div style="background:#fff;padding:10px 14px;border-radius:10px;border:1px solid #E2E8F0;">
          <small style="color:#64748B;font-weight:700;">AGUARDANDO APROVAÇÃO</small>
          <div style="font-size:16px;font-weight:900;color:#D97706;">${k.pending_orders || 0} pendente(s)</div>
        </div>
      `;
    } catch (_) {}
  };

  window.mcOpenAdminHub = function (tab) {
    document.getElementById('mcAdminHubModal').style.display = 'block';
    mcLoadStoreKpis();
    mcSwitchTab(tab || 'products');
  };

  window.mcSwitchTab = function (tab) {
    document.getElementById('mcTabProducts').style.display = tab === 'products' ? 'block' : 'none';
    document.getElementById('mcTabOrders').style.display = tab === 'orders' ? 'block' : 'none';
    document.getElementById('mcTabCoupons').style.display = tab === 'coupons' ? 'block' : 'none';
    document.getElementById('mcTabCompany').style.display = tab === 'company' ? 'block' : 'none';
    if (tab === 'products') mcLoadAdminProducts();
    if (tab === 'orders') mcLoadAdminStoreOrders();
    if (tab === 'coupons') mcLoadCoupons();
    if (tab === 'company') mcLoadCompanySettings();
  };

  window.mcResetProductForm = function () {
    const f = document.getElementById('mcNewProductForm');
    f.reset();
    document.getElementById('mcEditProdId').value = '';
    document.getElementById('mcProductFormTitle').textContent = 'Cadastrar Novo Produto';
    document.getElementById('mcBtnSubmitProd').textContent = '+ Publicar Produto na Vitrine';
  };

  window.mcEditProduct = function (id) {
    const p = cachedAdminProducts.find(x => x.id === id);
    if (!p) return;
    const f = document.getElementById('mcNewProductForm');
    document.getElementById('mcEditProdId').value = p.id;
    f.elements.name.value = p.name || '';
    f.elements.brand.value = p.brand || '';
    f.elements.category.value = p.category || 'Geral';
    f.elements.price_brl.value = p.price_brl || 0;
    f.elements.old_price_brl.value = p.old_price_brl || '';
    f.elements.weight_kg.value = p.weight_kg || 0.5;
    f.elements.stock.value = p.stock || 0;
    f.elements.badge.value = p.badge || '';
    f.elements.description.value = p.description || '';
    try {
      f.elements.variants_text.value = JSON.parse(p.variants_json || '[]').join(', ');
    } catch (_) {
      f.elements.variants_text.value = '';
    }
    document.getElementById('mcProductFormTitle').textContent = `Editando Produto #${p.id}: ${p.name}`;
    document.getElementById('mcBtnSubmitProd').textContent = '💾 Salvar Alterações do Produto';
    f.scrollIntoView({ behavior: 'smooth' });
  };

  window.mcLoadAdminProducts = async function () {
    const res = await fetch('/api/admin/store/products').then(r => r.json());
    const box = document.getElementById('mcProductsList');
    if (!res.success) return;
    cachedAdminProducts = res.products || [];
    box.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#0B192C;color:#E2BE53;text-align:left;">
        <th style="padding:8px;">Foto</th><th style="padding:8px;">Produto</th><th style="padding:8px;">Categoria</th><th style="padding:8px;">Preço Base</th><th style="padding:8px;">Peso</th><th style="padding:8px;">Estoque</th><th style="padding:8px;">Ações</th>
      </tr></thead>
      <tbody>${cachedAdminProducts.filter(p => p.active === 1).map(p => `
        <tr style="border-bottom:1px solid #E2E8F0;">
          <td style="padding:8px;"><img src="${p.image_url || '/logo.png'}" style="width:42px;height:42px;object-fit:contain;" /></td>
          <td style="padding:8px;"><strong>${p.name}</strong><br/><small>${p.brand || ''} • SKU ${p.sku || p.id}</small></td>
          <td style="padding:8px;">${p.category}</td>
          <td style="padding:8px;">R$ ${Number(p.price_brl).toFixed(2)}</td>
          <td style="padding:8px;">${p.weight_kg} kg</td>
          <td style="padding:8px;"><strong style="color:${p.stock <= 5 ? '#DC2626' : '#059669'};">${p.stock}</strong></td>
          <td style="padding:8px;display:flex;gap:6px;flex-wrap:wrap;">
            <button onclick="mcEditProduct(${p.id})" style="background:#0284C7;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;">Editar</button>
            <button onclick="mcFlashSale(${p.id})" style="background:#D97706;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;" title="Aplicar 15% OFF Relâmpago">⚡ -15%</button>
            <button onclick="mcDeleteProduct(${p.id})" style="background:#EF4444;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;">Excluir</button>
          </td>
        </tr>
      `).join('')}</tbody>
    </table>`;
  };

  window.mcSaveProduct = async function (e) {
    e.preventDefault();
    const editId = document.getElementById('mcEditProdId').value;
    const fd = new FormData(e.target);
    const url = editId ? `/api/admin/store/products/${editId}` : '/api/admin/store/products';
    const method = editId ? 'PUT' : 'POST';
    const res = await fetch(url, { method, body: fd }).then(r => r.json());
    alert(res.msg || 'Concluído');
    if (res.success) {
      mcResetProductForm();
      mcLoadAdminProducts();
    }
  };

  window.mcFlashSale = async function (id) {
    const res = await fetch('/api/admin/store/flash-sale', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product_id: id, discount_percent: 15 })
    }).then(r => r.json());
    if (res.success) {
      alert(`Promoção relâmpago (-15%) ativada em ${res.product.name}!`);
      mcLoadAdminProducts();
    }
  };

  window.mcDeleteProduct = async function (id) {
    if (!confirm('Remover este produto da vitrine?')) return;
    await fetch(`/api/admin/store/products/${id}`, { method: 'DELETE' });
    mcLoadAdminProducts();
  };

  window.mcSeedDemo = async function () {
    const res = await fetch('/api/admin/store/seed-demo', { method: 'POST' }).then(r => r.json());
    alert(res.msg);
    mcLoadAdminProducts();
  };

  window.mcLoadAdminStoreOrders = async function () {
    const res = await fetch('/api/admin/store/orders').then(r => r.json());
    const box = document.getElementById('mcStoreOrdersList');
    if (!res.success) return;
    box.innerHTML = res.orders.map(o => `
      <div style="border:1px solid #CBD5E1;border-radius:10px;padding:12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <strong>Pedido #${o.id} — ${o.client_name || 'Cliente'}</strong> (${o.client_phone || ''}) • <span style="color:#0284C7;font-weight:800;">${o.currency_chosen || 'BRL'} / ${o.payment_method || 'PIX'}</span><br/>
          <small>Rastreio: <b>${o.tracking_code || '-'}</b> | Destino: ${o.destination_country || 'Guiné-Bissau'} | Total: <b>R$ ${Number(o.total_brl).toFixed(2)}</b> (€ ${Number(o.total_eur || 0).toFixed(2)} | ${Number(o.total_cfa || 0).toLocaleString('pt-PT')} XOF)</small>
          ${o.items && o.items.length ? `<div style="font-size:12px;color:#334155;margin-top:4px;">Itens: ${o.items.map(i => `${i.quantity}x ${i.product_name}${i.selected_variant ? ' (' + i.selected_variant + ')' : ''}`).join(', ')}</div>` : ''}
          ${o.payment_receipt ? `<div style="margin-top:4px;"><a href="${o.payment_receipt}" target="_blank" style="color:#059669;font-weight:800;font-size:12px;">📎 Ver Comprovante Anexado pelo Cliente</a></div>` : ''}
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span style="padding:4px 10px;border-radius:999px;background:#0B192C;color:#E2BE53;font-size:12px;">${o.status}</span>
          <select onchange="if(this.value) mcUpdateOrderStatus(${o.id}, this.value)" style="padding:6px 10px;border-radius:6px;border:1px solid #CBD5E1;font-weight:700;">
            <option value="">Alterar Status...</option>
            <option value="Pago">✅ Pago & Liberar Envio</option>
            <option value="Em Trânsito Internacional">✈️ Em Trânsito Internacional</option>
            <option value="Entregue">🎉 Entregue ao Cliente</option>
            <option value="Cancelado">❌ Cancelar & Devolver Estoque</option>
          </select>
        </div>
      </div>
    `).join('') || '<p>Nenhum pedido registrado ainda.</p>';
  };

  window.mcUpdateOrderStatus = async function (orderId, newStatus) {
    if (newStatus === 'Cancelado' && !confirm('Cancelar este pedido e devolver os itens ao estoque?')) return;
    const res = await fetch('/api/admin/store/orders/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId, new_status: newStatus })
    }).then(r => r.json());
    alert(res.msg || 'Status atualizado!');
    mcLoadStoreKpis();
    mcLoadAdminStoreOrders();
  };

  window.mcLoadCoupons = async function () {
    const res = await fetch('/api/admin/store/coupons').then(r => r.json());
    const box = document.getElementById('mcCouponsList');
    if (!res.success) return;
    box.innerHTML = (res.coupons || []).map(c => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px;border:1px solid #E2E8F0;border-radius:8px;margin-bottom:8px;">
        <div>
          <strong>${c.code}</strong> — <span style="color:#059669;font-weight:800;">${c.discount_percent}% OFF</span>
          <small style="color:#64748B;margin-left:8px;">Mín: R$ ${Number(c.min_order_brl).toFixed(2)} • Usos: ${c.used_count}/${c.max_uses}</small>
        </div>
        <div style="display:flex;gap:6px;">
          <button onclick="mcToggleCoupon(${c.id})" style="padding:5px 10px;border-radius:6px;border:none;background:${c.active ? '#059669' : '#64748B'};color:#fff;cursor:pointer;">${c.active ? 'Ativo' : 'Inativo'}</button>
          <button onclick="mcDeleteCoupon(${c.id})" style="padding:5px 10px;border-radius:6px;border:none;background:#EF4444;color:#fff;cursor:pointer;">Excluir</button>
        </div>
      </div>
    `).join('') || '<p>Nenhum cupom cadastrado.</p>';
  };

  window.mcCreateCoupon = async function (e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target).entries());
    const res = await fetch('/api/admin/store/coupons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    }).then(r => r.json());
    alert(res.msg || 'Concluído');
    if (res.success) { e.target.reset(); mcLoadCoupons(); }
  };

  window.mcToggleCoupon = async function (id) {
    await fetch('/api/admin/store/coupons/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    mcLoadCoupons();
  };

  window.mcDeleteCoupon = async function (id) {
    if (!confirm('Excluir este cupom?')) return;
    await fetch(`/api/admin/store/coupons/${id}`, { method: 'DELETE' });
    mcLoadCoupons();
  };

  window.mcSyncFxRates = async function () {
    const res = await fetch('/api/admin/company-settings/sync-fx', { method: 'POST' }).then(r => r.json());
    alert(res.msg || 'Câmbio sincronizado.');
    if (res.success) mcLoadCompanySettings();
  };

  window.mcLoadCompanySettings = async function () {
    const res = await fetch('/api/admin/company-settings').then(r => r.json());
    if (!res.success) return;
    const form = document.getElementById('mcCompanyForm');
    Object.entries(res.settings).forEach(([k, v]) => {
      if (form.elements[k]) form.elements[k].value = v;
    });
  };

  window.mcSaveCompanySettings = async function (e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target).entries());
    const res = await fetch('/api/admin/company-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    }).then(r => r.json());
    alert(res.msg);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectAdminStoreUI);
  } else {
    injectAdminStoreUI();
  }
})();
