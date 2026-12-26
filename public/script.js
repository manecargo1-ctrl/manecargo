
window.maneCargoCompanyCfg = null;
async function getManeCargoCompanyCfg() {
    if (window.maneCargoCompanyCfg) return window.maneCargoCompanyCfg;
    try {
        const r = await fetch('/api/company/public').then(res => res.json());
        if (r.success && r.company) {
            window.maneCargoCompanyCfg = r.company;
            return r.company;
        }
    } catch (_e) {}
    return {
        company_name: 'Mané Cargo',
        company_slogan: 'AGÊNCIA DE LOGÍSTICA INTERNACIONAL',
        origin_address: '',
        origin_city: '',
        origin_phone: '',
        support_email: '',
        support_whatsapp: '',
        bissau_address: '',
        bissau_neighborhood: '',
        bissau_phone: ''
    };
}

async function loadAdminCompanySettings() {
    try {
        const res = await fetch('/api/admin/company-settings').then(r => r.json());
        if (!res.success || !res.settings) return;
        Object.entries(res.settings).forEach(([k, v]) => {
            const el = document.getElementById('cfg-' + k);
            if (el) el.value = v ?? '';
        });
    } catch (e) { console.error(e); }
}

async function saveAdminCompanySettings(e) {
    e.preventDefault();
    const keys = ['company_name','company_slogan','company_cnpj','origin_address','origin_city','origin_phone','admin_whatsapp','bissau_address','bissau_neighborhood','bissau_phone','support_email','support_whatsapp','pix_key','pix_holder','orange_money_number','air_freight_per_kg','sea_freight_per_kg','rate_eur_brl','rate_xof_brl'];
    const payload = {};
    keys.forEach(k => {
        const el = document.getElementById('cfg-' + k);
        if (el) payload[k] = el.value;
    });
    const res = await fetch('/api/admin/company-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }).then(r => r.json());
    window.maneCargoCompanyCfg = null;
    alert(res.msg || 'Configurações salvas!');
}

async function abrirZapSuporteManeCargo(texto) {
    const cfg = await getManeCargoCompanyCfg();
    const num = String(cfg.support_whatsapp || '').replace(/\D/g, '');
    if (!num) return alert('Configure o WhatsApp de Suporte em Empresa & Recibos no Painel Admin.');
    const q = texto ? '?text=' + encodeURIComponent(texto) : '';
    window.open('https://wa.me/' + num + q, '_blank');
}

let currentRole = 'employee';
let currentUser = null;
let globalPricePerKg = 0; 
let mediaRecorder;
let recordedChunks = [];
let currentStream = null;
let currentBlob = null;

// 👇 ADICIONE AQUI NO TOPO!
let itensNoCarrinho = []; 
let produtosOriginais = [];
let meuGraficoEstoque = null;
// 👇 ADICIONE BEM NO TOPO DO SEU script.js
var categoriaAtualLoja = 'Todos';
// O banco de dados salva em Reais (BRL). 
// Usamos window.COTACAO para o sistema inteiro (Vitrine e Carrinho) conseguir ver estes valores!
window.COTACAO = {
    BRL: 1,      // R$ 1 é R$ 1
    XOF: 120,    // R$ 1 = 120 Francos CFA (Ajuste conforme o câmbio atual)
    EUR: 0.18,   // R$ 1 = 0,18 Euros
    USD: 0.20    // R$ 1 = 0,20 Dólares
};

// Esta função deve ser chamada quando o cliente muda a moeda no menu dropdown
window.alterarMoedaLoja = function() {
    aplicarFiltrosLoja(); // Atualiza os preços na vitrine
    renderizarCarrinhoLateral(); // Atualiza os preços dentro da sacola
}
// ============================================================
// BLOQUEADOR DE NAVEGADOR INTERNO (WHATSAPP, INSTAGRAM, ETC)
// ============================================================
function checkInAppBrowser() {
    const ua = navigator.userAgent || navigator.vendor || window.opera;
    
    // Verifica se está dentro do WhatsApp, Facebook ou Instagram
    if (ua.indexOf('FBAN') > -1 || ua.indexOf('FBAV') > -1 || ua.indexOf('Instagram') > -1 || ua.indexOf('WhatsApp') > -1) {
        
        // Esconde tudo e mostra um aviso gigante para abrir no Chrome
        document.body.innerHTML = `
            <div style="padding: 30px; text-align: center; font-family: 'Arial', sans-serif; background: #0b4da2; color: white; height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; box-sizing: border-box;">
                <i class="fab fa-chrome" style="font-size: 60px; color: #d4af37; margin-bottom: 20px;"></i>
                <h2 style="color: #d4af37; margin-bottom: 10px;">Atenção!</h2>
                <p style="font-size: 16px; margin-bottom: 20px; line-height: 1.5;">Você abriu o nosso aplicativo por dentro do WhatsApp e isso limita algumas funções importantes (como o envio de comprovantes).</p>
                
                <div style="background: rgba(255,255,255,0.1); padding: 15px; border-radius: 8px; border: 1px solid #d4af37;">
                    <p style="font-size: 15px; margin: 0;">👉 Toque nos <strong>3 pontinhos</strong> (no canto superior da tela) e escolha:<br><br><strong style="color: #13d841;">"Abrir no Chrome"</strong> ou <strong>"Abrir no Navegador"</strong>.</p>
                </div>
            </div>
        `;
        return true;
    }
    return false;
}
// ==========================================
// CICÍ TOUR GUIDE (EFEITOS VISUAIS E SETAS)
// ==========================================
const CiciTour = {
    overlay: null,
    arrow: null,

    // Cria a camada escura e a seta
    initEfeitos: function() {
        if (!document.getElementById('cici-overlay')) {
            this.overlay = document.createElement('div');
            this.overlay.id = 'cici-overlay';
            this.overlay.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.7); z-index:9990; display:none; pointer-events:none; transition: all 0.3s;';
            document.body.appendChild(this.overlay);
        }
        if (!document.getElementById('cici-arrow')) {
            this.arrow = document.createElement('div');
            this.arrow.id = 'cici-arrow';
            this.arrow.innerHTML = '👉'; // Seta piscando
            this.arrow.style.cssText = 'position:fixed; z-index:9995; font-size:40px; display:none; animation: bounceX 1s infinite; pointer-events:none;';
            document.body.appendChild(this.arrow);
            
            // Adiciona a animação da seta no CSS
            const style = document.createElement('style');
            style.innerHTML = `@keyframes bounceX { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(-15px); } }`;
            document.head.appendChild(style);
        }
    },

    // Ilumina um elemento específico e aponta a seta
    focarElemento: function(elementId, mensagemAyla) {
        this.initEfeitos();
        const el = document.getElementById(elementId) || document.querySelector(elementId);
        
        if (!el) return;

        // Traz o elemento para frente do overlay
        el.style.position = 'relative';
        el.style.zIndex = '9991';
        el.style.background = '#fff'; // Garante que fique visível

        this.overlay.style.display = 'block';

        // Calcula a posição para colocar a seta ao lado esquerdo do elemento
        const rect = el.getBoundingClientRect();
        this.arrow.style.top = `${rect.top + (rect.height / 2) - 20}px`;
        this.arrow.style.left = `${rect.left - 50}px`;
        this.arrow.style.display = 'block';

        // Faz a Ayla falar
        if (!CiciAI.isOpen) CiciAI.toggle();
        CiciAI.addMessage(mensagemAyla, 'cici');
    },

    limparFoco: function(elementId) {
        const el = document.getElementById(elementId) || document.querySelector(elementId);
        if (el) {
            el.style.zIndex = '';
            el.style.position = '';
        }
        if(this.overlay) this.overlay.style.display = 'none';
        if(this.arrow) this.arrow.style.display = 'none';
    }
};

// Roda a verificação assim que o script carrega
checkInAppBrowser();
// ==========================================
// AUTO-LOGIN (Ao atualizar a página)
// ==========================================
async function checkAutoLogin() {
    try {
        const res = await fetch('/api/check-session');
        const data = await res.json();

        if (data.loggedIn) {
            // Salva dados globais
            currentUser = data.user;
            currentRole = data.user.role;

            // --- NOVO: ATUALIZA O NOME NA TELA ---
            const nameDisplay = document.getElementById('user-name-display');
            if (nameDisplay && currentUser.name) {
                // Pega só o primeiro nome (Ex: "João Silva" vira "João")
                const firstName = currentUser.name.split(' ')[0];
                nameDisplay.innerText = firstName;
            }
            // -------------------------------------
                   // 👇 PUXA OS ITENS DA SACOLA QUE O CLIENTE DEIXOU ONTEM!
            if (currentRole === 'client') {
                recuperarCarrinhoDaMemoriaDoCelular();
            }
            // Esconde Login e Mostra Dashboard
            document.getElementById('login-screen').classList.add('hidden');
            
            if (currentRole === 'admin') {
                window.location.href = 'dashboard-admin.html'; 
            } else {
                if(window.location.pathname.includes('index') || window.location.pathname === '/') {
                     window.location.href = 'dashboard-client.html';
                } else {
                     showSection('home-view'); 
                }
            }
        }
    } catch (error) {
        console.log("Sessão expirada ou inválida.");
    }
}
// Executa ao abrir a página
document.addEventListener('DOMContentLoaded', () => {
    checkAutoLogin();
});
// ==========================================
// 1. FUNÇÕES DE VALIDAÇÃO MATEMÁTICA (CPF/NIF)
// ==========================================

function isValidCPF(cpf) {
    cpf = cpf.replace(/[^\d]+/g, '');
    if (cpf == '') return false;
    // Elimina CPFs invalidos conhecidos
    if (cpf.length != 11 || 
        cpf == "00000000000" || 
        cpf == "11111111111" || 
        cpf == "22222222222" || 
        cpf == "33333333333" || 
        cpf == "44444444444" || 
        cpf == "55555555555" || 
        cpf == "66666666666" || 
        cpf == "77777777777" || 
        cpf == "88888888888" || 
        cpf == "99999999999")
            return false;
    
    // Valida 1o digito
    let add = 0;
    for (let i = 0; i < 9; i ++) add += parseInt(cpf.charAt(i)) * (10 - i);
    let rev = 11 - (add % 11);
    if (rev == 10 || rev == 11) rev = 0;
    if (rev != parseInt(cpf.charAt(9))) return false;
    
    // Valida 2o digito
    add = 0;
    for (let i = 0; i < 10; i ++) add += parseInt(cpf.charAt(i)) * (11 - i);
    rev = 11 - (add % 11);
    if (rev == 10 || rev == 11) rev = 0;
    if (rev != parseInt(cpf.charAt(10))) return false;
    
    return true;
}

function isValidPT_NIF(nif) {
    // Validação básica de NIF Portugal
    if (!['1', '2', '3', '5', '6', '8', '9'].includes(nif.substr(0, 1)) && 
        !['45', '70', '71', '72', '74', '75', '77', '79'].includes(nif.substr(0, 2))) {
        return false;
    }
    const total = nif[0] * 9 + nif[1] * 8 + nif[2] * 7 + nif[3] * 6 + nif[4] * 5 + nif[5] * 4 + nif[6] * 3 + nif[7] * 2;
    const modulo11 = total % 11;
    const comparador = modulo11 < 2 ? 0 : 11 - modulo11;
    return nif[8] == comparador;
}

// ==========================================
// 2. CONFIGURAÇÃO AVANÇADA DE MÁSCARAS
// ==========================================

const countryData = {
    'GW': { code: '245', phoneMask: '+{245} 00 000 00 00', docMask: '000000000' }, // Guiné (Biométrico)
    'BR': { code: '55',  phoneMask: '+{55} (00) 00000-0000', docMask: '000.000.000-00' }, // Brasil (CPF)
    'PT': { code: '351', phoneMask: '+{351} 000 000 000', docMask: '000000000' }, // Portugal (NIF)
    'SN': { code: '221', phoneMask: '+{221} 00 000 00 00', docMask: '0 000 0000 00000' }, // Senegal
    'MA': { code: '212', phoneMask: '+{212} 0 00 00 00 00', docMask: '00000000' }, // Marrocos
    'US': { code: '1',   phoneMask: '+{1} (000) 000-0000', docMask: '000-00-0000' }, // EUA
    'FR': { code: '33',  phoneMask: '+{33} 0 00 00 00 00', docMask: '000000000000' }, // França
    'ES': { code: '34',  phoneMask: '+{34} 000 000 000', docMask: '00000000a' }, // Espanha (NIE/DNI aceita letra no fim)
    'UK': { code: '44',  phoneMask: '+{44} 0000 000000', docMask: '000000000' }, // UK
    'BE': { code: '32',  phoneMask: '+{32} 000 00 00 00', docMask: '00.00.00-000.00' }, // Bélgica
    'CV': { code: '238', phoneMask: '+{238} 000 00 00', docMask: '000000000' }, // Cabo Verde
    'default': { code: '', phoneMask: '00000000000000', docMask: '********************' }
};

let phoneMaskInstance = null;
let docMaskInstance = null;

function updateMasks() {
    if (typeof IMask === 'undefined') return;

    const countrySelect = document.getElementById('reg-country');
    const phoneInput = document.getElementById('reg-phone');
    const docInput = document.getElementById('reg-doc');
    const loginCard = document.querySelector('.login-card') || document.querySelector('.auth-glass-card');

    if (!countrySelect || !phoneInput || !docInput) return;

    const country = countrySelect.value;
    const data = countryData[country] || countryData['default'];

    // --- NOVIDADE: ATUALIZA BANDEIRA NO FUNDO ---
    // Remove qualquer classe de bandeira anterior
    loginCard.className = loginCard.className.replace(/\bbg-flag-\S+/g, '');
    // Adiciona a nova classe de bandeira
    loginCard.classList.add(`bg-flag-${country}`);

    // --- 1. MÁSCARA DE TELEFONE ---
    if (phoneMaskInstance) phoneMaskInstance.destroy();
    try {
        phoneMaskInstance = IMask(phoneInput, {
            mask: data.phoneMask,
            lazy: false,
            placeholderChar: '_' 
        });
    } catch (e) { console.error(e); }

    // --- 2. MÁSCARA DE DOCUMENTO ---
    if (docMaskInstance) docMaskInstance.destroy();
    try {
        docMaskInstance = IMask(docInput, {
            mask: data.docMask,
            prepare: (str) => str.toUpperCase()
        });
        
        // Placeholders dinâmicos
        if (country === 'BR') docInput.placeholder = "CPF (Ex: 123.456.789-00)";
        else if (country === 'PT') docInput.placeholder = "NIF (Ex: 123456789)";
        else if (country === 'GW') docInput.placeholder = "Nº Documento (9 dígitos)";
        else docInput.placeholder = "Número do Documento";
        
    } catch (e) { console.error(e); }
}

// Inicializa
document.addEventListener('DOMContentLoaded', () => {
    if(document.getElementById('reg-country')) updateMasks();
    checkAutoLogin(); // Sua função de login existente
});
// --- LOGIN COM A INTERVENÇÃO DA AYLA ---
document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const loginInput = document.getElementById('login-user').value;
    const passInput = document.getElementById('login-pass').value;
    
    // Tenta fazer o login
    try {
        const res = await fetch('/api/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ login: loginInput, password: passInput, role: currentRole })
        });
        
        const data = await res.json();
        
        if(data.success) {
            localStorage.setItem('userRole', data.role);
            
            // Sucesso! Vai para o painel
            if (data.role === 'client') {
                window.location.href = 'dashboard-client.html';
            } else if (data.role === 'employee') {
                window.location.href = 'dashboard-employee.html';
            } else {
                window.location.href = 'dashboard-admin.html';
            }
        } else {
            // ===============================================
            // A MÁGICA DA AYLA ACONTECE AQUI SE DER ERRO!
            // ===============================================
            if (currentRole === 'client') {
                // Chama a Ayla para ajudar o cliente
                acionarAjudaDaAyla(loginInput);
            } else {
                // Se for Admin/Staff, só dá o erro normal
                alert("Erro de acesso: " + data.msg);
            }
        }
    } catch (err) {
        console.error(err);
        alert("Erro de conexão ao tentar fazer login.");
    }
});
// ==========================================
// VERIFICAR CLIENTES ANTIGOS AO FAZER LOGIN
// ==========================================
function verificarClienteAntigoNoLogin(dadosDoCliente) {
    const nome = dadosDoCliente.nome;
    const email = dadosDoCliente.email;
    const telefone = dadosDoCliente.telefone;

    // Passamos os dados antigos dele pelo mesmo validador
    const dadosCorretos = validarDadosCadastro(nome, email, telefone);

    if (!dadosCorretos) {
        // Se os dados estiverem bagunçados, nós forçamos ele a corrigir!
        alert("⚠️ Notamos que os seus dados de contato (Nome, Email ou Celular) estão incorretos no nosso sistema. Para sua segurança e para receber atualizações das suas encomendas, por favor, atualize-os agora.");
        
        // AQUI VOCÊ PODE ABRIR UM MODAL DE "ATUALIZAR PERFIL" 
        // Em vez de deixar ele ir pro painel, obriga ele a preencher um formulário de correção.
        // abrirModalCorrecaoDados(); 
        
        return false; // Impede ele de ver o painel enquanto não arrumar
    }

    // Se estiver tudo ok, deixa ele entrar no painel
    console.log("Dados antigos conferidos. Acesso Liberado!");
    window.location.href = "painel.html"; // ou a rota do seu painel
}
// FUNÇÃO QUE CRIA O BALÃO DA AYLA, FAZ PISCAR E FALA EM VOZ ALTA!
function acionarAjudaDaAyla(emailDigitado) {
    // 1. Cria o balão visual da Ayla
    let ciciMsg = document.getElementById('cici-login-msg');
    if (!ciciMsg) {
        ciciMsg = document.createElement('div');
        ciciMsg.id = 'cici-login-msg';
        ciciMsg.innerHTML = `
            <div style="display:flex; align-items:center; gap:15px; background:rgba(10, 25, 49, 0.95); padding:15px 20px; border-radius:15px; border:2px solid #009ee3; box-shadow:0 10px 30px rgba(0,158,227,0.4); color:#fff; max-width:350px;">
                <div style="font-size:35px; animation: bounce 2s infinite;">👩‍💻</div>
                <div>
                    <strong style="color:#009ee3; font-size:16px;">Assistente Ayla diz:</strong><br>
                    <span style="font-size:14px; line-height:1.4;">Oi! 🙋‍♀️ Não encontrei essa conta. Você é novo por aqui? Clique em <b>Criar Conta Agora</b> e faça seu cadastro rapidinho!</span>
                </div>
            </div>
        `;
        ciciMsg.style.position = 'fixed';
        ciciMsg.style.bottom = '30px';
        ciciMsg.style.right = '20px';
        ciciMsg.style.zIndex = '9999';
        ciciMsg.style.transform = 'translateY(150px)';
        ciciMsg.style.opacity = '0';
        ciciMsg.style.transition = 'all 0.6s cubic-bezier(0.68, -0.55, 0.265, 1.55)';
        document.body.appendChild(ciciMsg);
    }

    // Faz a Ayla subir na tela
    setTimeout(() => {
        ciciMsg.style.transform = 'translateY(0)';
        ciciMsg.style.opacity = '1';
    }, 100);

    // ==========================================
    // 🎙️ A MÁGICA DA VOZ DA AYLA ACONTECE AQUI
    // ==========================================
    const textoFalado = "Oi! Não encontrei essa conta. Você é novo por aqui? Clique em Criar Conta e faça seu cadastro rapidinho!";
    const vozAyla = new SpeechSynthesisUtterance(textoFalado);
    vozAyla.lang = 'pt-BR'; // Idioma
    vozAyla.rate = 1.0; // Velocidade
    vozAyla.pitch = 1.2; // Voz mais fina/feminina
    
    // Cancela e fala
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(vozAyla);
    // ==========================================

    // 2. Faz o NOVO BOTÃO DOURADO "Criar Conta Agora" piscar intensamente
    const btnCadastro = document.getElementById('btn-cadastro');
    if (btnCadastro) {
        // Guarda o estilo original
        const boxSOriginal = btnCadastro.style.boxShadow;
        const transOriginal = btnCadastro.style.transform;

        // Aplica o super brilho azul e aumenta o botão
        btnCadastro.style.transition = 'all 0.3s';
        btnCadastro.style.boxShadow = '0 0 30px #009ee3, 0 0 10px #fff';
        btnCadastro.style.transform = 'scale(1.05)';
        btnCadastro.style.border = '2px solid #fff';

        // Volta ao normal depois de 6 segundos
        setTimeout(() => {
            btnCadastro.style.boxShadow = boxSOriginal;
            btnCadastro.style.transform = transOriginal;
            btnCadastro.style.border = 'none';
        }, 6000);
    }

    // 3. Preenche automaticamente o e-mail no formulário
    if (emailDigitado && emailDigitado.includes('@')) {
        const regEmailInput = document.getElementById('reg-email');
        if(regEmailInput) regEmailInput.value = emailDigitado;
    }
    
    // A Ayla vai embora da tela depois de 9 segundos
    setTimeout(() => {
        if (ciciMsg) {
            ciciMsg.style.transform = 'translateY(150px)';
            ciciMsg.style.opacity = '0';
            setTimeout(() => ciciMsg.remove(), 600);
        }
    }, 9000);
}
// ==========================================
// 3. LÓGICA DE CADASTRO RIGOROSA
// ==========================================

document.getElementById('register-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const pass = document.getElementById('reg-pass').value;
    const pass2 = document.getElementById('reg-pass2').value;
    const name = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const country = document.getElementById('reg-country').value;
    
    // Pega o valor do documento direto do input (com ou sem máscara)
    const docInput = document.getElementById('reg-doc').value.trim();
    // ========================================================
    // 🛡️ NOVO: GUARDA-COSTAS DE NOME E EMAIL
    // ========================================================
    if (name.includes('@') || name.toLowerCase().includes('.com')) {
        return alert("❌ O campo NOME está incorreto. Digite seu Nome e Sobrenome, não o seu email.");
    }
    if (name.trim().split(' ').length < 2) {
        return alert("❌ Por favor, digite seu Nome e Sobrenome completos.");
    }
    const regexEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!regexEmail.test(email)) {
        return alert("❌ O EMAIL digitado é inválido. Digite um email correto (Ex: nome@gmail.com).");
    }
    // --- A. Validação de Senha ---
    if (pass !== pass2) return alert('❌ As senhas não coincidem!');
    if (pass.length < 6) return alert('❌ A senha deve ter no mínimo 6 caracteres.');

    // --- B. Validação de Telefone ---
    // Pega o valor do telefone. Se tiver máscara do iMask, pega o valor sem máscara. Se não tiver, pega o valor direto.
    const finalPhone = typeof phoneMaskInstance !== 'undefined' && phoneMaskInstance ? phoneMaskInstance.unmaskedValue : document.getElementById('reg-phone').value;

    if (!finalPhone || finalPhone.length < 8) {
         return alert('❌ Telefone incompleto ou inválido!');
    }

    // --- C. Validação de Documento (A flexibilidade para estrangeiros) ---
    let finalDoc = docInput;

    // Se o país for Brasil e a máscara estiver ativa, aplica validação estrita
    if (country === 'BR') {
        if (typeof docMaskInstance !== 'undefined' && docMaskInstance) {
             if (!docMaskInstance.masked.isComplete) {
                 return alert('❌ O CPF/CNPJ está incompleto.');
             }
             finalDoc = docMaskInstance.unmaskedValue; // Pega só os números
        } else {
             finalDoc = docInput.replace(/\D/g, ''); // Segurança caso a máscara falhe
        }
        
        // Aqui você pode manter sua função isValidCPF se ela existir no seu código
        if (typeof isValidCPF === 'function' && finalDoc.length === 11 && !isValidCPF(finalDoc)) {
            return alert('❌ CPF Inválido! Verifique os números digitados.');
        }
    } 
    // Se o país for Portugal, aplica validação estrita (se a função existir)
    else if (country === 'PT' && typeof isValidPT_NIF === 'function') {
         if (!isValidPT_NIF(docInput)) {
             return alert('❌ NIF de Portugal inválido!');
         }
    } 
    // SE FOR OUTRO PAÍS: Verifica apenas se não está vazio ou muito curto
    else {
        if (finalDoc.length < 4) {
            return alert(`❌ O documento digitado para ${country} é muito curto ou inválido.`);
        }
    }

    // --- D. Envio dos Dados ---
    const formData = {
        name: name,
        email: email,
        phone: finalPhone, 
        country: country,
        document: country === 'BR' ? finalDoc : finalDoc.toUpperCase(), // Maiúsculo para passaportes
        password: pass
    };

    const btn = e.target.querySelector('button');
    const oldText = btn.innerText;
    btn.innerText = "Verificando...";
    btn.disabled = true;
        if (btnNative) btnNative.disabled = true;

    try {
        const res = await fetch('/api/register', { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json' }, 
            body: JSON.stringify(formData)
        });
        
        const data = await res.json();
        
        if(data.success) { 
            alert('✅ Cadastro realizado com sucesso!\nFaça login para continuar.'); 
            if (typeof showLogin === 'function') showLogin(); 
            document.getElementById('register-form').reset();
            if (typeof updateMasks === 'function') updateMasks(); 
        } else { 
            alert('Erro: ' + data.msg); 
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão ao cadastrar.");
    } finally {
        btn.innerText = oldText;
        btn.disabled = false;
        if (btnNative) btnNative.disabled = false;
    }
});
function showSection(sectionId) {
    console.log("Navegando para:", sectionId);

    // 1. Oculta todos os painéis e seções de forma cirúrgica (sem quebrar sub-elementos internos)
    const allSections = document.querySelectorAll('.container > section, section, .painel-view');
    allSections.forEach(sec => {
        sec.classList.add('hidden');
        sec.style.display = 'none'; 
    });

    // 2. Mostra a seção desejada e salva no navegador para não sumir no F5
    const target = document.getElementById(sectionId);
    if (target) {
        target.classList.remove('hidden');
        target.style.display = 'block'; 
        localStorage.setItem('activeTab', sectionId);
    } else {
        console.warn("⚠️ A aba", sectionId, "não foi encontrada no HTML!");
    }

    // 3. Atualiza os botões do menu com match exato da seção
    const safeSec = String(sectionId || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const secRegex = new RegExp("showSection\\(['\"]" + safeSec + "['\"]\\)");
    const navButtons = document.querySelectorAll('.nav-links button, .bottom-nav-item, .nav-item');
    navButtons.forEach(btn => {
        const oc = btn.getAttribute('onclick') || '';
        const isMatch = secRegex.test(oc);
        btn.classList.toggle('active', isMatch);
        if (btn.closest('.dashboard-nav')) {
            btn.classList.toggle('mc-adm-active', isMatch);
        }
    });

    // 4. CARREGAMENTO SEGURO DE DADOS (Une todas as abas antigas e novas com trava antiquebra)
    switch(sectionId) {
        case 'delivery-view':    if(typeof loadDeliveryList === 'function') loadDeliveryList(); break;
        case 'orders-view':      if(typeof loadOrders === 'function') loadOrders(); break;
        case 'schedule-view':    if(typeof loadSchedules === 'function') loadSchedules(); break;
        case 'box-view':         if(typeof loadBoxes === 'function') loadBoxes(); break;
        case 'price-section':    if(typeof loadPrice === 'function') loadPrice(); break;
        case 'billing-view':     if(typeof loadClientInvoices === 'function') loadClientInvoices(); break; 
        case 'history-view':     if(typeof loadHistory === 'function') loadHistory(); break;
        case 'labels-view':      if(typeof loadLabels === 'function') loadLabels(); break;
        case 'expenses-view':    if(typeof loadExpenses === 'function') loadExpenses(); break;
        case 'logs-view':        if(typeof loadSystemLogs === 'function') loadSystemLogs(); break;
        case 'access-logs-view': if(typeof loadAccessLogs === 'function') loadAccessLogs(); break;
        case 'shipments-view':   if(typeof loadShipments === 'function') loadShipments(); break;
        case 'receipts-view':    if(typeof loadReceipts === 'function') loadReceipts(); break;
        case 'finances-view':    if(typeof loadFinances === 'function') loadFinances(); break;
        case 'employees-view':   if(typeof loadEmployees === 'function') loadEmployees(); break; 
        case 'clients-view':     if(typeof loadClients === 'function') loadClients(); break;
    }

    // 5. REGRA DA LOJA: Mostrar/Esconder componentes flutuantes
    const btnSacola = document.getElementById('nav-sacola');
    const btnPedidos = document.getElementById('nav-pedidos');
    const videoFlutuante = document.getElementById('floating-carousel-container');

    if (sectionId === 'store-view') {
        if (btnSacola) btnSacola.style.display = 'flex';
        if (btnPedidos) btnPedidos.style.display = 'flex';
        if (videoFlutuante) videoFlutuante.style.display = 'block'; 
    } else {
        if (btnSacola) btnSacola.style.display = 'none';
        if (btnPedidos) btnPedidos.style.display = 'none';
        if (videoFlutuante) videoFlutuante.style.display = 'none';
    }

    // 6. REGRA ESPECIAL DE VÍDEOS (Diferencia Admin/Funcionário de Cliente)
    if(sectionId === 'videos-section') {
        if(typeof currentUser !== 'undefined' && currentUser && currentUser.role !== 'client') {
            if(typeof loadOrdersForVideo === 'function') loadOrdersForVideo();
            if(typeof loadAdminVideos === 'function') loadAdminVideos();
        } else {
            if(typeof loadClientVideos === 'function') loadClientVideos();
        }
    }
}
async function initDashboard() {
    try {
        const res = await fetch('/api/user');
        
        if(res.status !== 200) {
            console.warn("Sessão inválida.");
            return window.location.href = 'index.html';
        }

        currentUser = await res.json();
        
        // Exibe cargo no topo
        const roleDisplay = document.getElementById('user-role-display');
        if(roleDisplay) roleDisplay.innerText = `| ${currentUser.role.toUpperCase()}`;

        // Preenche perfil se for cliente
        if(currentUser.role === 'client' && document.getElementById('profile-name')) {
            document.getElementById('profile-name').value = currentUser.name || '';
            document.getElementById('profile-email').value = currentUser.email || '';
            document.getElementById('profile-phone').value = currentUser.phone || '';

            // --- ATUALIZA A FOTO NAS DUAS TELAS ---
            const imgDisplay = document.getElementById('profile-img-display');
            if(currentUser.profile_pic && imgDisplay) {
                const urlFoto = '/uploads/' + currentUser.profile_pic + '?v=' + new Date().getTime();
                
                // 1. Atualiza na aba Perfil
                imgDisplay.src = urlFoto;
                
                // 2. Atualiza na aba Início (O bonequinho do topo!)
                const vipImg = document.getElementById('vip-profile-img');
                if (vipImg) vipImg.src = urlFoto;
            }

            // --- BÔNUS: ATUALIZA O NOME NA TELA INICIAL ---
            const nameDisplay = document.getElementById('user-name-display');
            if (nameDisplay && currentUser.name) {
                // Pega só o primeiro nome da pessoa (ex: "Mamadu") para ficar amigável
                nameDisplay.innerText = currentUser.name.split(' ')[0];
            }
        }
        // --- AQUI ESTAVA O ERRO DO PREÇO ZERADO ---
        // O "await" obriga o código a parar aqui até o preço ser carregado do servidor
        await loadPrice(); 
        
        // Só depois de ter o preço, carregamos as listas
        if(currentUser.role !== 'client') loadClients();
        loadOrders();
        loadSchedules();

        // Recupera aba anterior
        const lastTab = localStorage.getItem('activeTab');
        if (lastTab && document.getElementById(lastTab)) {
            showSection(lastTab);
        } else {
            if(currentUser.role === 'client') showSection('orders-view'); 
            else showSection('orders-view'); 
        }

    } catch (error) {
        console.error("Erro ao iniciar dashboard:", error);
    }
}

// --- CONFIGURAÇÃO DE PREÇO (AGORA ASSÍNCRONA) ---
async function loadPrice() {
    try {
        const res = await fetch('/api/config/price');
        const data = await res.json();
        
        // Atualiza a variável global
        globalPricePerKg = parseFloat(data.price) || 0;
        
        // Atualiza input se existir
        const input = document.getElementById('price-input');
        if(input) input.value = globalPricePerKg;
        
        // Se a aba de Box estiver aberta, recarrega para atualizar valores
        const boxSection = document.getElementById('box-view');
        if(boxSection && !boxSection.classList.contains('hidden')) {
            loadBoxes();
        }
        console.log("Preço carregado:", globalPricePerKg);
    } catch (e) {
        console.error("Erro ao carregar preço:", e);
    }
}

async function savePrice() {
    const input = document.getElementById('price-input');
    if (!input) return;
    const price = Number(String(input.value).replace(',', '.'));
    if (!Number.isFinite(price) || price < 0) {
        return alert('Digite um valor válido maior ou igual a zero.');
    }

    try {
        const res = await fetch('/api/config/price', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ price })
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            alert('Preço atualizado com sucesso!');
            loadPrice();
        } else {
            alert(data.msg || ('Erro ' + res.status + ' ao salvar preço.'));
        }
    } catch (err) {
        console.error('Erro ao salvar preço:', err);
        alert('Erro de conexão ao salvar preço.');
    }
}

// --- SISTEMA DE ENCOMENDAS E CAIXAS INTELIGENTE (TURBINADO) ---
let boxLimit = 50; // Quantas caixas mostrar por vez

async function loadBoxes() {
    const tbody = document.getElementById('box-table-body');
    const summaryContainer = document.getElementById('box-summary-container');
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="mc-list-state-cell" style="text-align:center; padding:18px;">Carregando caixas... <i class="fas fa-spinner fa-spin"></i></td></tr>';
    if (summaryContainer) summaryContainer.innerHTML = '';

    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    try {
        const res = await fetch('/api/boxes');
        if (res.status === 401) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Sessão expirada</strong>Faça login novamente para ver seus boxes.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div></td></tr>';
            return;
        }
        if (res.status === 429) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e tente atualizar.<br><button type="button" onclick="loadBoxes()">Tentar novamente</button></div></td></tr>';
            return;
        }
        if (!res.ok) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Não foi possível carregar os boxes</strong>Erro ' + Number(res.status) + ' no servidor.<br><button type="button" onclick="loadBoxes()">Tentar novamente</button></div></td></tr>';
            return;
        }
        let list = await res.json();
        if (!Array.isArray(list)) list = [];
        const toggleBtn = document.getElementById('toggle-boxes');
        const showCompleted = toggleBtn ? toggleBtn.checked : false;
        const isClient = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client');

        const filterSelect = document.getElementById('filter-box-lote');
        let loteSelecionado = filterSelect ? filterSelect.value : 'Todos';
        if (isClient) {
            const mainFilter = document.getElementById('main-shipment-filter');
            if (mainFilter) {
                loteSelecionado = mainFilter.value !== '' ? mainFilter.value : 'Todos';
            }
        }

        if (filterSelect) {
            const lotesUnicos = [...new Set(list.map(b => b.lote || 'Sem Lote'))].sort();
            let htmlFiltro = '<option value="Todos">📦 Todos os Envios</option>';
            lotesUnicos.forEach(l => { htmlFiltro += '<option value="' + esc(l) + '">✈️ ' + esc(l) + '</option>'; });
            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === 'Todos') filterSelect.value = loteSelecionado;
        }

        if (loteSelecionado !== 'Todos') {
            list = list.filter(b => (b.lote || 'Sem Lote') === loteSelecionado);
        }
        if (!tbody) return;

        const boxTotals = {};
        list.forEach(b => {
            const status = b.status || b.order_status || '';
            if ((status === 'Entregue' || status === 'Pago') && !isClient && !showCompleted) return;
            const code = b.box_code || 'SEM-BOX';
            if (code === 'SEM-BOX') return;
            const lote = b.lote || 'Sem Lote';
            const weight = parseFloat(b.order_weight) || 0;
            const chaveUnica = lote + ' | ' + code;
            if (!boxTotals[chaveUnica]) boxTotals[chaveUnica] = { lote, code, peso: 0 };
            boxTotals[chaveUnica].peso += weight;
        });

        if (summaryContainer && Object.keys(boxTotals).length > 0) {
            summaryContainer.innerHTML = Object.values(boxTotals).map(dados =>
                '<div style="background:#f4f9ff; border-left:4px solid #00b1ea; padding:10px 15px; border-radius:4px; box-shadow:0 1px 3px rgba(0,0,0,0.1); min-width:150px; flex:1;">'
                + '<span style="font-size:11px; color:#555; text-transform:uppercase;">📦 ' + esc(dados.lote) + '</span><br>'
                + '<strong style="font-size:18px; color:#0b4da2;">' + esc(dados.code) + '</strong><br>'
                + '<span style="font-size:11px; color:#555;">Peso Total:</span> '
                + '<strong style="font-size:16px; color:#d4af37;">' + dados.peso.toFixed(2) + ' KG</strong>'
                + '</div>'
            ).join('');
        }

        list.sort((a, b) => String(a.box_code || '').localeCompare(String(b.box_code || ''), undefined, { numeric: true, sensitivity: 'base' }));

        let htmlBuffer = '';
        let itensRenderizados = 0;
        let totalValidos = 0;
        const limit = Number(typeof boxLimit !== 'undefined' ? boxLimit : 50) || 50;
        const priceKg = Number(typeof globalPricePerKg !== 'undefined' ? globalPricePerKg : 0) || 0;

        for (let i = 0; i < list.length; i++) {
            const b = list[i];
            const status = b.status || b.order_status || '';
            if ((status === 'Entregue' || status === 'Pago') && !isClient && !showCompleted) continue;
            totalValidos++;
            if (itensRenderizados >= limit) continue;

            const individualWeight = parseFloat(b.order_weight) || 0;
            const freightValue = individualWeight * priceKg;
            const nfValue = parseFloat(b.nf_amount) || 0;
            const finalTotal = parseFloat(b.amount) || (freightValue + nfValue);
            const boxIdNum = Number(b.id) || 0;
            const boxCode = String(b.box_code || '-');

            let act = '-';
            if (!isClient) {
                act = '<button type="button" data-box-code="' + esc(boxCode) + '" onclick="printSimpleBoxLabel(this.dataset.boxCode)" style="color:white; background:#ff9800; border:none; padding:5px 10px; cursor:pointer; border-radius:4px; margin-right:5px;" title="Imprimir Etiqueta da Caixa"><i class="fas fa-tag"></i> Etiqueta para Caixa</button>'
                    + '<button type="button" onclick="deleteBox(' + boxIdNum + ')" style="color:white; background:#dc3545; border:none; padding:5px 10px; cursor:pointer; border-radius:4px;">Excluir</button>';
            } else {
                const recName = String(b.receiver_name || '');
                const recDoc = String(b.receiver_doc || '');
                const firstWord = recName.trim().split(/\s+/)[0] || '';
                const textoBtn = recName ? ('✅ Destinatário: ' + esc(firstWord)) : '👤 Informar Destinatário';
                const corBtn = recName ? '#16a34a' : '#f5c542';
                const corTexto = recName ? '#fff' : '#0f172a';
                const classePulse = recName ? '' : 'pulse-action';
                act = '<button type="button" class="' + classePulse + '" data-box-id="' + boxIdNum + '" data-rec-name="' + esc(recName) + '" data-rec-doc="' + esc(recDoc) + '" onclick="openReceiverModal(Number(this.dataset.boxId), this.dataset.recName, this.dataset.recDoc)" style="background:' + corBtn + '; color:' + corTexto + '; border:none; padding:7px 12px; cursor:pointer; border-radius:8px; font-weight:700; font-size:12px;">' + textoBtn + '</button>';
            }

            const clientCell = !isClient ? '<td data-label="Cliente">' + esc(b.client_name || '-') + '</td>' : '<td style="display:none;">' + esc(b.client_name || '-') + '</td>';
            htmlBuffer += '<tr>'
                + '<td data-label="N° Box" style="font-weight:bold; color:#0b4da2; font-size:15px;">📦 ' + esc(boxCode) + '</td>'
                + clientCell
                + '<td data-label="Ref. Encomenda">' + esc(b.order_code || '-') + '</td>'
                + '<td data-label="Peso">' + individualWeight.toFixed(2) + ' Kg</td>'
                + '<td data-label="Valor Estimado" style="font-weight:bold; color:#059669;">R$ ' + finalTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</td>'
                + '<td data-label="Produtos">' + esc(b.products || '-') + '</td>'
                + '<td data-label="Ações" class="mc-list-actions-cell">' + act + '</td>'
                + '</tr>';
            itensRenderizados++;
        }

        if (totalValidos === 0) {
            htmlBuffer = '<tr><td colspan="7" class="mc-list-state-cell"><div class="mc-list-state"><strong>Nenhum box encontrado</strong>Ainda não há caixas cadastradas para este filtro.</div></td></tr>';
        } else if (totalValidos > limit) {
            htmlBuffer += '<tr><td colspan="7" class="mc-list-state-cell" style="text-align:center; padding:18px;">'
                + '<button type="button" onclick="loadMoreBoxes()" style="background:#00b1ea; color:white; border:none; padding:10px 20px; border-radius:8px; cursor:pointer; font-weight:bold; width:100%; max-width:300px;">'
                + '<i class="fas fa-chevron-down"></i> Mostrar mais caixas antigas...</button></td></tr>';
        }

        tbody.innerHTML = htmlBuffer;
        if(typeof makeTablesResponsive === 'function') makeTablesResponsive();
        
        // (Isso fica no finalzinho da loadBoxes no script.js)
        if (currentUser.role === 'client') {
            populateClientMainFilter();
            updateSmartGreeting(); 
        }

    } catch (e) {
        console.error("Erro ao carregar boxes:", e);
    }
}

// Função auxiliar para o botão "Carregar Mais"
function loadMoreBoxes() {
    boxLimit += 50; // Aumenta o limite em mais 50
    loadBoxes(); // Recarrega a tabela com o novo limite
}

// Resetar o limite quando o botão de filtro mudar (opcional, mas recomendado)
document.getElementById('toggle-boxes')?.addEventListener('change', () => {
    boxLimit = 50; // Volta o limite para 50 ao mudar o filtro
    loadBoxes();
});
// ==========================================
// FUNÇÃO CRIAR ENCOMENDA (AGORA COM LOTES/ENVIOS 📦✈️)
// ==========================================
async function createOrder() {
    // 1. Pega os dados do formulário
    const clientSelect = document.getElementById('order-client-select');
    const clientId = clientSelect.value;
    const code = document.getElementById('order-code').value;
    const desc = document.getElementById('order-desc').value;
    const weight = document.getElementById('order-weight').value;
    const status = document.getElementById('order-status').value;
    
    // PEGANDO O LOTE (1º Envio, 2º Envio, etc)
    const loteSelect = document.getElementById('order-lote');
    const lote = loteSelect ? loteSelect.value : 'Sem Lote';

    // 2. Validação simples
    if (!clientId || !code || !weight) {
        return alert("Preencha Cliente, Código e Peso!");
    }

    // --- A TRAVA DE SEGURANÇA! ---
    // Pega o texto da opção que foi selecionada para checar se tem o símbolo de alerta
    const clienteTexto = clientSelect.options[clientSelect.selectedIndex].text;
    if (clienteTexto.includes('⚠️')) {
        const confirmar = confirm("⚠️ ATENÇÃO: Este cliente já possui uma encomenda ativa na Mané Cargo! Tem certeza absoluta de que deseja criar mais uma?");
        if (!confirmar) return; // Se o admin clicar em "Cancelar", a função para aqui!
    }
    // ----------------------------------------

    const data = {
        client_id: clientId,
        code: code,
        description: desc,
        weight: weight,
        status: status,
        lote: lote // <-- MÁGICA: O LOTE AGORA VAI PARA O SERVIDOR!
    };

    try {
        // 3. Envia para o servidor
        const res = await fetch('/api/orders/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        const json = await res.json();

        if (json.success) {
            alert("✅ Encomenda criada com sucesso no " + lote + "!");
            
            // 4. Limpa e fecha
            document.getElementById('new-order-form').reset();
            // Limpa o campo de busca que criamos
            if(document.getElementById('order-client-search')) document.getElementById('order-client-search').value = '';
            
            closeModal('modal-order');
            
            // 5. Atualiza a lista na tela (clientes e encomendas)
            loadOrders();
            loadClients(); // Chama de novo para atualizar as tags ⚠️
        } else {
            alert("Erro ao criar: " + (json.msg || "Verifique se o código já existe."));
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão com o servidor.");
    }
}
// ========================================================
// ✅ SELECIONAR TODAS AS ENCOMENDAS (MÓVEL & DESKTOP)
// ========================================================
window.estadoSelecaoEncomendas = false;

function alternarSelecaoEncomendas(checkboxClicado) {
    // Se o clique veio da caixinha do cabeçalho, segue o que ela ditar
    if (checkboxClicado && checkboxClicado.type === 'checkbox') {
        window.estadoSelecaoEncomendas = checkboxClicado.checked;
    } else {
        // Se veio do botão azul grande, inverte o estado atual
        window.estadoSelecaoEncomendas = !window.estadoSelecaoEncomendas;
    }

    // Procura e marca/desmarca todas as caixinhas geradas dentro da tabela de encomendas
    const caixasNaTabela = document.querySelectorAll('#orders-list input[type="checkbox"]');
    caixasNaTabela.forEach(caixa => {
        caixa.checked = window.estadoSelecaoEncomendas;
    });

    // Mantém a caixinha master do cabeçalho em perfeita sincronia
    const chkMaster = document.getElementById('selectAllOrders');
    if (chkMaster) {
        chkMaster.checked = window.estadoSelecaoEncomendas;
    }
}

// Substitui ou garante o funcionamento da função chamada no clique do cabeçalho original
function toggleAllOrderCheckboxes(elemento) {
    alternarSelecaoEncomendas(elemento);
}
async function createBox(e) {
    if(e) e.preventDefault();

    // 1. Captura os ELEMENTOS primeiro (para verificar se existem)
    const clientEl = document.getElementById('box-client-select');
    const orderEl = document.getElementById('box-order-select');
    const codeEl = document.getElementById('box-code');
    const prodEl = document.getElementById('box-products');
    const amountEl = document.getElementById('box-amount'); // <--- Esse pode ser null no painel de funcionário
    
    // PEGANDO O NOVO CAMPO DE LOTE 📦✈️
    const loteEl = document.getElementById('box-lote');

    // Se por acaso o HTML não carregou direito, evita erro
    if(!clientEl || !codeEl) {
        return alert("Erro de interface: Campos obrigatórios não encontrados.");
    }

    // 2. Pega os valores com segurança
    const clientVal = clientEl.value;
    const codeVal = codeEl.value.trim().toUpperCase();
    const orderVal = orderEl ? orderEl.value : ""; // Se não existir, vazio
    const prodVal = prodEl ? prodEl.value : "";   // Se não existir, vazio
    
    // Se o campo de valor (amountEl) existir, pega o valor. Se não existir (funcionário), usa 0.
    const amountVal = amountEl ? amountEl.value : 0; 

    // Se o campo Lote existir, pega o valor, senão usa 'Sem Lote'
    const loteVal = loteEl && loteEl.value.trim() !== "" ? loteEl.value.trim() : "Sem Lote";

    if(!clientVal || !codeVal) {
        return alert("Erro: O Cliente e o Número do Box são obrigatórios.");
    }

    const d = {
        client_id: clientVal,
        order_id: orderVal === "" ? null : orderVal, 
        box_code: codeVal,
        products: prodVal,
        amount: amountVal === "" ? 0 : amountVal,
        lote: loteVal // <--- MÁGICA: O LOTE AGORA VIAJA PARA O BANCO DE DADOS!
    };

    try {
        const res = await fetch('/api/boxes/create', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(d)
        });
        
        const json = await res.json();

        if(json.success) {
            closeModal('modal-box'); 
            
            // Reseta o formulário
            const form = document.getElementById('new-box-form');
            if(form) form.reset();
            
            loadBoxes(); // O filtro inteligente que fizemos antes vai rodar aqui!
            alert("✅ Box criado com sucesso no " + loteVal + "!");
        } else {
            console.error("Erro servidor:", json);
            const msg = json.err ? json.err.message : (json.msg || "Erro desconhecido");
            
            if (msg.includes("FOREIGN KEY")) {
                alert("Erro: O Cliente selecionado não confere.");
            } else if (msg.includes("UNIQUE")) {
                alert("Erro: Já existe um Box com este código.");
            } else {
                alert("❌ Erro ao salvar: " + msg);
            }
        }
    } catch (err) {
        console.error(err);
        alert("Erro de conexão com o sistema.");
    }
}
async function deleteBox(id) {
    if(confirm('Apagar esta caixa?')) {
        await fetch('/api/boxes/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
        loadBoxes();
    }
}
// ============================================================
// PUXAR LOTES NO AGENDAMENTO (CÉREBRO INTELIGENTE 🧠)
// ============================================================
async function loadScheduleLots() {
    const select = document.getElementById('sched-lote');
    if (!select) return;
    
    // Mostra que está carregando para você saber que o clique funcionou
    select.innerHTML = '<option value="">Buscando Envios... ⏳</option>';
    
    try {
        // 1. Puxa todas as caixas, igualzinho faz nos recibos!
        const response = await fetch('/api/boxes');
        const boxes = await response.json();
        
        // 2. Aprende quais lotes existem (ignorando os vazios)
        const todosOsLotes = boxes.map(b => b.lote).filter(l => l && l.trim() !== '');
        const lotesUnicos = [...new Set(todosOsLotes)];
        
        // 3. Monta as opções bonitinhas
        let html = '<option value="">📦 Selecione o Envio/Lote</option>';
        
        lotesUnicos.sort().forEach(lote => {
            html += `<option value="${lote}">✈️ ${lote}</option>`;
        });

        // 4. Se não achar nada, avisa
        if(lotesUnicos.length === 0) {
            html += '<option value="" disabled>Nenhum envio encontrado nas caixas</option>';
        }
        
        // 5. Joga tudo na tela
        select.innerHTML = html;
        
    } catch (e) {
        console.error("Erro ao carregar lotes do agendamento:", e);
        select.innerHTML = '<option value="">Erro ao carregar lotes</option>';
    }
}
// FUNÇÃO ATUALIZADA: Criar Vaga com Intervalo de Datas
async function createAvailability(e) {
    e.preventDefault();
    
    const loteValue = document.getElementById('sched-lote').value;
    
    // Trava de segurança: obriga a escolher o envio!
    if (!loteValue) {
        alert('⚠️ ATENÇÃO: Você precisa selecionar um Envio/Lote antes de criar as vagas!');
        return;
    }

    const data = {
        start_date: document.getElementById('sched-start-date').value,
        end_date: document.getElementById('sched-end-date').value, // 🚀 NOVA DATA
        start_time: document.getElementById('sched-start').value,
        end_time: document.getElementById('sched-end').value,
        max_slots: document.getElementById('sched-slots').value,
        lote: loteValue 
    };

    // Trava: a data inicial não pode ser maior que a final
    if (data.start_date > data.end_date) {
        alert("⚠️ A Data de Início não pode ser maior que a Data Final!");
        return;
    }

    const res = await fetch('/api/schedule/create-availability', { 
        method: 'POST', 
        headers: {'Content-Type':'application/json'}, 
        body: JSON.stringify(data)
    });

    const json = await res.json();
    if(json.success) { 
        alert(`✅ Vagas liberadas para o ${loteValue}! Os clientes deste envio foram notificados.`); 
        loadSchedules(); 
    } else {
        alert('Erro ao criar vagas: ' + (json.msg || ''));
    }
}

// 3. FUNÇÃO ATUALIZADA: Carregar as agendas (Acorda a lista de lotes e quebra o Cache!)
async function loadSchedules() {
    if (typeof loadScheduleLots === 'function') loadScheduleLots();
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const container = document.getElementById('available-slots-container');
    const tbody = document.getElementById('client-schedule-list');
    const isClient = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client');

    if (isClient && container) {
        container.innerHTML = '<div class="mc-sch-state">Carregando horários disponíveis... <i class="fas fa-spinner fa-spin"></i></div>';
    }
    if (isClient && tbody) {
        tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell" style="text-align:center; padding:16px;">Carregando histórico...</td></tr>';
    }

    try {
        const tempoAgora = Date.now();
        const [resSlots, resAppoint] = await Promise.all([
            fetch('/api/schedule/slots-15min?t=' + tempoAgora, { cache: 'no-store' }),
            fetch('/api/schedule/appointments?t=' + tempoAgora, { cache: 'no-store' })
        ]);

        if (resSlots.status === 401 || resAppoint.status === 401) {
            const msg401 = '<div class="mc-sch-state error"><strong>Sessão expirada</strong>Faça login novamente para ver a agenda.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div>';
            if (container) container.innerHTML = msg401;
            if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell">' + msg401 + '</td></tr>';
            return;
        }
        if (resSlots.status === 429 || resAppoint.status === 429) {
            const msg429 = '<div class="mc-sch-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e clique em atualizar.<br><button type="button" onclick="loadSchedules()">Tentar novamente</button></div>';
            if (container) container.innerHTML = msg429;
            if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell">' + msg429 + '</td></tr>';
            return;
        }
        if (!resSlots.ok || !resAppoint.ok) {
            const msgErr = '<div class="mc-sch-state error"><strong>Não foi possível carregar a agenda</strong>Tente novamente em instantes.<br><button type="button" onclick="loadSchedules()">Tentar novamente</button></div>';
            if (container) container.innerHTML = msgErr;
            if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell">' + msgErr + '</td></tr>';
            return;
        }

        const responseSlots = await resSlots.json();
        const appointmentsRaw = await resAppoint.json();
        const isBloqueado = Boolean(responseSlots && responseSlots.status === 'bloqueado');
        const slots15min = (responseSlots && Array.isArray(responseSlots.data)) ? responseSlots.data : [];
        const appointments = Array.isArray(appointmentsRaw) ? appointmentsRaw : [];

        if (!isClient) {
            if (typeof renderAdminSchedule === 'function') renderAdminSchedule(appointments);
            if (typeof renderAdminAvailabilities === 'function') renderAdminAvailabilities();
            return;
        }

        if (container) {
            if (isBloqueado) {
                container.innerHTML = '<div class="mc-sch-state warn"><i class="fas fa-lock" style="font-size:32px; margin-bottom:10px; display:block;"></i><strong>Agenda Bloqueada</strong>Para liberar o agendamento de recolha ou entrega, é necessário ter pelo menos uma fatura <strong>Paga</strong> de um envio com vagas abertas.<br><button type="button" onclick="showSection(\'billing-view\')">Ir para Faturas</button></div>';
            } else {
                const bookedDates = appointments.filter(a => a.status !== 'Cancelado').map(a => a.date);
                const groups = {};
                slots15min.forEach(slot => {
                    if (!groups[slot.date]) groups[slot.date] = [];
                    groups[slot.date].push(slot);
                });

                const daysHtml = [];
                for (const [date, slots] of Object.entries(groups)) {
                    const availableSlots = slots.filter(s => Number(s.available) > 0);
                    if (availableSlots.length === 0) continue;
                    const alreadyBookedThisDay = bookedDates.includes(date);
                    const dateObj = new Date(String(date) + 'T00:00:00');
                    const dateStr = isNaN(dateObj.getTime()) ? String(date) : dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
                    const tagHtml = alreadyBookedThisDay ? '<span class="mc-sch-day-tag">Já agendado</span>' : '';
                    const btnsHtml = availableSlots.map(slot => {
                        const availId = Number(slot.availability_id) || 0;
                        const sDate = esc(slot.date || '');
                        const sTime = esc(slot.time || '');
                        const disAttr = alreadyBookedThisDay ? ' disabled' : '';
                        return '<button type="button" class="mc-sch-slot" data-avail-id="' + availId + '" data-date="' + sDate + '" data-time="' + sTime + '" onclick="bookSlot(Number(this.dataset.availId), this.dataset.date, this.dataset.time)"' + disAttr + '>' + sTime + '</button>';
                    }).join('');
                    daysHtml.push('<div class="mc-sch-day"><h4><span>📅 ' + esc(dateStr) + '</span>' + tagHtml + '</h4><div class="mc-sch-slots">' + btnsHtml + '</div></div>');
                }

                container.innerHTML = daysHtml.length > 0
                    ? daysHtml.join('')
                    : '<div class="mc-sch-state"><strong>Sem horários disponíveis</strong>Não há vagas abertas para agendamento no momento.</div>';
            }
        }

        if (tbody) {
            if (appointments.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell"><div class="mc-sch-state"><strong>Nenhum agendamento ainda</strong>Escolha um horário acima para reservar seu atendimento.</div></td></tr>';
            } else {
                tbody.innerHTML = appointments.map(app => {
                    const st = String(app.status || '');
                    const stLower = st.toLowerCase();
                    const badgeCls = (stLower.includes('cancel') || stLower.includes('recus'))
                        ? 'cancelled'
                        : (stLower.includes('confirm') || stLower.includes('conclu') || stLower.includes('aprov') ? 'ok' : '');
                    const canCancel = st !== 'Cancelado' && st !== 'Recusado';
                    const appId = Number(app.id) || 0;
                    const btn = canCancel
                        ? '<button type="button" class="mc-sch-cancel" onclick="cancelBooking(' + appId + ')">Cancelar</button>'
                        : '<span style="color:#94a3b8;">—</span>';
                    const dtTxt = typeof formatDate === 'function' ? formatDate(app.date) : String(app.date || '-');
                    return '<tr>'
                        + '<td data-label="Data">' + esc(dtTxt) + '</td>'
                        + '<td data-label="Horário"><strong>' + esc(app.time_slot || '-') + '</strong></td>'
                        + '<td data-label="Status"><span class="mc-sch-badge ' + badgeCls + '">' + esc(st) + '</span></td>'
                        + '<td data-label="Ações">' + btn + '</td>'
                        + '</tr>';
                }).join('');
            }
        }
    } catch (err) {
        console.error('Erro ao carregar agendamentos:', err);
        const msgNet = '<div class="mc-sch-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadSchedules()">Tentar novamente</button></div>';
        if (container) container.innerHTML = msgNet;
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="mc-sch-state-cell">' + msgNet + '</td></tr>';
    }
}

async function bookSlot(availId, date, time) {
    if(!confirm(`Confirmar agendamento dia ${formatDate(date)} às ${time}?`)) return;
    
    const res = await fetch('/api/schedule/book', { 
        method: 'POST', 
        headers: {'Content-Type':'application/json'}, 
        body: JSON.stringify({ availability_id: availId, date: date, time: time }) 
    });
    const json = await res.json();
    
    if(json.success) { 
        alert('✅ Sucesso! Seu horário está garantido.'); 
    } else {
        alert('❌ Ops: ' + json.msg);
    }
    
    // 🚀 MÁGICA 3: Se deu erro ou sucesso, forçamos a tela a se atualizar!
    // Assim, se o cliente clicou num "fantasma", a tela pisca e o fantasma some.
    loadSchedules();
}

// Funções Administrativas de Agenda
async function renderAdminAvailabilities() {
    const res = await fetch('/api/schedule/availability');
    const list = await res.json();
    const tbody = document.getElementById('admin-availability-list');
    if(!tbody) return;
    tbody.innerHTML = '';
    list.forEach(item => {
        tbody.innerHTML += `<tr><td>${formatDate(item.date)}</td><td>${item.start_time}</td><td>${item.end_time}</td><td>${item.max_slots}</td><td><button onclick="deleteAvailability(${item.id})" style="color:white; background:red; border:none; padding:5px; cursor:pointer;">Excluir</button></td></tr>`;
    });
}

async function deleteAvailability(id) {
    if(!confirm('Isso excluirá todos os agendamentos deste dia. Continuar?')) return;
    await fetch('/api/schedule/delete-availability', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({id}) });
    renderAdminAvailabilities();
}

function renderAdminSchedule(appointments) {
    const tbody = document.getElementById('admin-schedule-list');
    if(!tbody) return;
    tbody.innerHTML = '';
    
    // 1. Ordenar por data e hora para garantir que a lista faça sentido
    const sorted = [...appointments].sort((a, b) => {
        return a.date.localeCompare(b.date) || a.time_slot.localeCompare(b.time_slot);
    });

    let lastDate = ""; // Variável para controlar quando a data muda

    sorted.forEach(app => {
        // 2. Se a data mudou, cria uma linha de separação bonitinha
        if (app.date !== lastDate) {
            const dataFormatada = new Date(app.date + 'T00:00:00').toLocaleDateString('pt-BR', {
                weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
            });

            tbody.innerHTML += `
                <tr style="background-color: #f0f4f8;">
                    <td colspan="5" style="text-align: center; font-weight: bold; color: #0b4da2; padding: 15px 0; text-transform: capitalize;">
                        📅 ${dataFormatada}
                    </td>
                </tr>
            `;
            lastDate = app.date;
        }

        // 3. Lógica das cores dos status (mantida do seu código)
        let badgeClass = 'bg-success'; 
        if (app.status === 'Pendente') badgeClass = 'bg-warning'; 
        if (app.status === 'Recusado' || app.status === 'Cancelado') badgeClass = 'bg-danger';

        // 4. Desenha a linha do cliente
        tbody.innerHTML += `
            <tr style="border-bottom: 1px solid #eee;">
                <td data-label="Data" style="color: #666; font-size: 12px;">${formatDate(app.date)}</td>
                <td data-label="Horário" style="font-weight: bold; color: #0b4da2;">${app.time_slot}</td>
                <td data-label="Cliente" style="font-weight: bold;">${app.client_name}</td>
                <td data-label="Tel">${app.client_phone || '-'}</td>
                <td data-label="Status">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <span class="badge ${badgeClass}">${app.status}</span>
                        <button onclick="deleteAppointmentRecord(${app.id})" style="color:red; background:none; border:none; cursor:pointer; font-size:16px;" title="Apagar Histórico">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    });
}
// ==========================================
// FUNÇÃO: EXCLUIR CONTA DO CLIENTE
// ==========================================
async function excluirMinhaConta() {
    const confirmacao1 = confirm("⚠️ ATENÇÃO: Tem certeza que deseja excluir sua conta na Mané Cargo?");
    if (!confirmacao1) return;

    const confirmacao2 = prompt("Esta ação é IRREVERSÍVEL e apagará seu acesso.\n\nPara continuar, digite a palavra: EXCLUIR");
    if (confirmacao2 !== "EXCLUIR") {
        alert("Exclusão cancelada pela segurança.");
        return;
    }

    try {
        const res = await fetch('/api/client/me', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json().catch(() => null);

        if (res.status === 401) {
            alert("Sua sessão expirou. Faça login novamente.");
            window.location.href = '/';
            return;
        }
        if (res.status === 429) {
            alert("Muitas tentativas em sequência. Aguarde um instante e tente novamente.");
            return;
        }
        if (!res.ok || !data || !data.success) {
            const msg = (data && (data.msg || data.message)) || ('Erro ' + res.status + ' ao excluir conta.');
            alert("❌ " + msg);
            return;
        }

        alert("Sua conta foi excluída com sucesso. Sentiremos sua falta!");
        window.location.href = '/';
    } catch (error) {
        console.error("Erro ao excluir conta:", error);
        alert("❌ Erro de conexão com o servidor. Tente novamente mais tarde.");
    }
}
async function deleteAppointmentRecord(id) {
    if(!confirm("Tem certeza que deseja apagar este registro do histórico permanentemente?")) return;
    
    try {
        const res = await fetch(`/api/schedule/delete-appointment/${id}`, { method: 'DELETE' });
        const json = await res.json();
        if(json.success) {
            loadSchedules(); // recarrega a tabela
        } else {
            alert("Erro ao excluir registro.");
        }
    } catch(e) {
        alert("Erro de conexão ao excluir.");
    }
}
async function updateScheduleStatus(id, newStatus) {
    if(!confirm(`Alterar para ${newStatus}?`)) return;
    await fetch('/api/schedule/status', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ id: id, status: newStatus }) });
    loadSchedules();
}

async function cancelBooking(id) {
    if(!confirm('Deseja cancelar?')) return;
    await fetch('/api/schedule/cancel', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ id: id }) });
    loadSchedules();
}

// --- FUNÇÕES AUXILIARES ---
function formatDate(dateStr) { if(!dateStr) return ''; const [y, m, d] = dateStr.split('-'); return `${d}/${m}/${y}`; }
// Função atualizada para o novo design Dark/Gold
function setRole(role) {
    currentRole = role;

    // 1. Seleciona todos os botões dentro do seletor de cargos
    const buttons = document.querySelectorAll('#role-selector button');

    // 2. Reseta TODOS os botões para o estado inativo (Cinza)
    buttons.forEach(b => {
        b.style.background = '#eee';
        b.style.color = '#333';
        b.classList.remove('btn-primary'); 
        b.classList.add('btn'); 
    });

    // 3. Ativa o estilo apenas no botão do cargo selecionado (Azul/Gold)
    const activeBtn = document.getElementById(`btn-${role}`);
    if(activeBtn) {
        activeBtn.style.background = '#0b4da2'; // Azul do seu tema
        activeBtn.style.color = '#fff';         // Texto branco
    }

    // 4. Lógica de visibilidade dos links (Esqueci senha / Cadastro)
    const linksContainer = document.getElementById('client-links');
    if (linksContainer) {
        if (role !== 'client') {
            linksContainer.classList.add('hidden');
        } else {
            linksContainer.classList.remove('hidden');
        }
    } else {
        const r = document.getElementById('register-link');
        const f = document.getElementById('forgot-pass');
        if (role !== 'client') {
            if(r) r.style.display = 'none'; 
            if(f) f.style.display = 'none';
        } else {
            if(r) r.style.display = 'block'; 
            if(f) f.style.display = 'block';
        }
    }

    // 5. --- NOVA LÓGICA: OCULTAR BIOMETRIA PARA ADMIN/EMPLOYEE ---
    const btnBio = document.getElementById('btn-biometria-login');
    if (btnBio) {
        if (role !== 'client') {
            // Se for Admin ou Funcionário, o botão desaparece completamente
            btnBio.style.display = 'none';
        } else {
            // Se for Cliente, o botão volta a aparecer (formato flex para ícone+texto)
            btnBio.style.display = 'flex';
        }
    }
}
// No arquivo script.js

function showRegister() {
    // Esconde Login, Mostra Cadastro
    document.getElementById('login-form').classList.add('hidden');
    document.getElementById('register-form').classList.remove('hidden');
    
    // --- SEGURANÇA VISUAL ---
    // Esconde os botões de Funcionário e Admin
    document.getElementById('btn-employee').style.display = 'none';
    document.getElementById('btn-admin').style.display = 'none';

    // Força a seleção ser "Cliente" automaticamente
    setRole('client');

    updateMasks();
}

function showLogin() {
    // Esconde Cadastro, Mostra Login
    document.getElementById('register-form').classList.add('hidden');
    document.getElementById('login-form').classList.remove('hidden');

    // Mostra os botões novamente (para o staff poder logar)
    document.getElementById('btn-employee').style.display = 'inline-block';
    document.getElementById('btn-admin').style.display = 'inline-block';

    // === CORREÇÃO DA BANDEIRA FANTASMA ===
    // Pega o cartão de login
    const loginCard = document.querySelector('.login-card');
    if (loginCard) {
        // Remove TODAS as classes de bandeira que possam estar presas lá
        loginCard.classList.remove(
            'bg-flag-GW', 'bg-flag-BR', 'bg-flag-PT', 'bg-flag-SN', 
            'bg-flag-US', 'bg-flag-FR', 'bg-flag-ES', 'bg-flag-MA', 
            'bg-flag-UK', 'bg-flag-CV'
        );
    }
}
// A LINHA DO ERRO ESTAVA AQUI (updateMasks duplicada) - FOI REMOVIDA
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
function logout() { fetch('/api/logout'); window.location.href = 'index.html'; }

// ==========================================
// MÓDULO: GESTÃO DE CLIENTES PELO ADMIN
// ==========================================

// Variáveis para as máscaras do formulário de Admin
let adminPhoneMaskInstance = null;
let adminDocMaskInstance = null;

// Função para aplicar as máscaras de acordo com o país (igual ao login, mas pro Modal Admin)
function updateAdminMasks() {
    const country = document.getElementById('admin-reg-country').value;
    const phoneInput = document.getElementById('admin-reg-phone');
    const docInput = document.getElementById('admin-reg-doc');

    if (adminPhoneMaskInstance) { adminPhoneMaskInstance.destroy(); adminPhoneMaskInstance = null; }
    if (adminDocMaskInstance) { adminDocMaskInstance.destroy(); adminDocMaskInstance = null; }
    phoneInput.value = '';
    docInput.value = '';

    if (country === 'BR') {
        adminPhoneMaskInstance = IMask(phoneInput, { mask: '+55 (00) 00000-0000' });
        adminDocMaskInstance = IMask(docInput, { mask: '000.000.000-00' });
        docInput.placeholder = "CPF do Cliente";
    } else if (country === 'PT') {
        adminPhoneMaskInstance = IMask(phoneInput, { mask: '+351 000 000 000' });
        adminDocMaskInstance = IMask(docInput, { mask: '000000000' }); 
        docInput.placeholder = "NIF de Portugal";
    } else if (country === 'GW') {
        adminPhoneMaskInstance = IMask(phoneInput, { mask: '+245 000000000' });
        docInput.placeholder = "Nº de Identificação / Passaporte";
    } else {
        docInput.placeholder = "Documento Oficial";
    }
}

// Envia o formulário do Modal para a ROTA DE REGISTRO ORIGINAL
async function adminRegisterClient(e) {
    e.preventDefault();

    const country = document.getElementById('admin-reg-country').value;
    const name = document.getElementById('admin-reg-name').value.trim();
    const email = document.getElementById('admin-reg-email').value.trim();
    const pass = document.getElementById('admin-reg-pass').value;
    const docInput = document.getElementById('admin-reg-doc').value.trim();
    
    // Tratamento de telefone e documento igual ao login publico
    const finalPhone = adminPhoneMaskInstance ? adminPhoneMaskInstance.unmaskedValue : document.getElementById('admin-reg-phone').value;
    
    let finalDoc = docInput;
    if (country === 'BR') {
        finalDoc = adminDocMaskInstance ? adminDocMaskInstance.unmaskedValue : docInput.replace(/\D/g, '');
    }

    if (!finalPhone || finalPhone.length < 8) return alert('❌ Telefone incompleto ou inválido!');
    if (pass.length < 6) return alert('❌ A senha deve ter no mínimo 6 caracteres.');

    const formData = {
        name: name,
        email: email,
        phone: finalPhone, 
        country: country,
        document: country === 'BR' ? finalDoc : finalDoc.toUpperCase(),
        password: pass,
        // Mandamos uma flag para a API saber que foi o Admin quem criou, 
        // assim não precisa fazer auto-login.
        createdByAdmin: true 
    };

    const btn = document.getElementById('btn-admin-save-client');
    const oldText = btn.innerText;
    btn.innerText = "Salvando...";
    btn.disabled = true;

    try {
        // Aproveitamos a mesma rota de registro que você já tem pronta!
        const res = await fetch('/api/register', { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json' }, 
            body: JSON.stringify(formData)
        });
        
        const data = await res.json();
        
        if(data.success) { 
            alert(`✅ Cliente ${name} cadastrado com sucesso!`); 
            closeModal('modal-new-client-admin');
            document.getElementById('admin-register-client-form').reset();
            loadClients(); // Recarrega a tabela imediatamente
        } else { 
            alert('Erro ao cadastrar: ' + data.msg); 
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão ao salvar o cliente.");
    } finally {
        btn.innerText = oldText;
        btn.disabled = false;
    }
}

// Função para o Admin Forçar o Reset de Senha por dentro do sistema
async function adminResetClientPassword(clientId, clientName) {
    const novaSenha = prompt(`🔒 DEFINIR NOVA SENHA\n\nDigite a nova senha para o cliente ${clientName}:\n(Mínimo de 6 caracteres)`);
    
    if (!novaSenha) return; // Cancelou
    if (novaSenha.length < 6) return alert("❌ A senha deve ter no mínimo 6 caracteres.");

    if (!confirm(`Confirma a alteração da senha do cliente ${clientName} para: ${novaSenha} ?\nO cliente precisará usar esta nova senha para entrar.`)) return;

    try {
        const res = await fetch('/api/admin-reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: clientId, newPassword: novaSenha })
        });

        const data = await res.json();

        if (data.success) {
            alert(`✅ Senha do cliente ${clientName} alterada com sucesso!`);
        } else {
            alert(`❌ Erro: ${data.msg}`);
        }
    } catch (error) {
        console.error(error);
        alert("Erro ao comunicar com o servidor.");
    }
}

// ==========================================
// FUNÇÃO AUXILIAR PARA PEGAR INICIAIS 
// ==========================================
function pegarIniciais(nomeCompleto) {
    if (!nomeCompleto) return "U";
    const partes = nomeCompleto.trim().split(" ");
    if (partes.length === 1) return partes[0].charAt(0).toUpperCase();
    return (partes[0].charAt(0) + partes[partes.length - 1].charAt(0)).toUpperCase();
}

// ==========================================
// ATUALIZAÇÃO DA FUNÇÃO LOAD CLIENTS (OTIMIZADA 🚀)
// ==========================================
let clientsLimit = 50; // Variável global de limite

async function loadClients() {
    try {
        const esc = (v) => (typeof mcEscHtml === 'function')
            ? mcEscHtml(v)
            : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const tbody = document.getElementById('clients-list');
        if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:18px;">Carregando clientes... <i class="fas fa-spinner fa-spin"></i></td></tr>';

        const res = await fetch('/api/clients');
        if (res.status === 401) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px; color:#b91c1c;">Sessão expirada. <a href="/">Faça login novamente</a>.</td></tr>';
            return;
        }
        if (res.status === 403) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px; color:#b91c1c;">Acesso restrito para listar clientes.</td></tr>';
            return;
        }
        if (res.status === 429) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos e tente novamente.</td></tr>';
            return;
        }
        if (!res.ok) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px; color:#b91c1c;">Não foi possível carregar clientes (Erro ' + Number(res.status) + ').</td></tr>';
            return;
        }
        const rawList = await res.json();
        const list = Array.isArray(rawList) ? rawList : [];

        let clientesComEncomenda = [];
        try {
            const resOrd = await fetch('/api/orders');
            if (resOrd.ok) {
                const ordList = await resOrd.json();
                if (Array.isArray(ordList)) {
                    clientesComEncomenda = ordList.filter(o => o && o.status !== 'Entregue').map(o => String(o.client_id));
                }
            }
        } catch (e) { console.warn('Aviso: Não foi possível checar encomendas ativas.'); }

        const selects = [
            document.getElementById('order-client-select'),
            document.getElementById('box-client-select')
        ];
        let selectOptionsHtml = '<option value="">Selecione o Cliente...</option>';
        list.forEach(c => {
            if (c && c.name) {
                const cid = Number(c.id) || 0;
                const aviso = clientesComEncomenda.includes(String(cid)) ? ' ⚠️ [JÁ TEM ENCOMENDA]' : '';
                selectOptionsHtml += '<option value="' + cid + '">' + esc(c.name) + aviso + ' | ' + esc(c.email || 'Sem email') + '</option>';
            }
        });
        selects.forEach(sel => { if (sel) sel.innerHTML = selectOptionsHtml; });

        if (tbody) {
            let htmlBuffer = '';
            let renderizados = 0;
            let totalValidos = 0;
            const limit = Number(typeof clientsLimit !== 'undefined' ? clientsLimit : 50) || 50;

            for (let i = 0; i < list.length; i++) {
                const c = list[i];
                if (!c || !c.name) continue;
                totalValidos++;
                if (renderizados >= limit) continue;

                const cid = Number(c.id) || 0;
                const cname = String(c.name || '');
                const activeFlag = Number(c.active) ? 1 : 0;
                const initials = (typeof pegarIniciais === 'function') ? String(pegarIniciais(cname) || '?') : (cname.trim().slice(0, 2).toUpperCase() || '?');

                let actionBtn = '';
                if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'employee')) {
                    const btnColor = activeFlag ? '#dc3545' : '#28a745';
                    const btnText = activeFlag ? 'Desativar' : 'Ativar';
                    const toggleBtn = '<button type="button" onclick="toggleClient(' + cid + ',' + (activeFlag ? 0 : 1) + ')" style="color:white; background:' + btnColor + '; border:none; padding:5px 10px; border-radius:6px; cursor:pointer; font-weight:600;" title="' + btnText + ' Cliente">' + btnText + '</button>';
                    const resetBtn = '<button type="button" data-client-id="' + cid + '" data-client-name="' + esc(cname) + '" onclick="adminResetClientPassword(Number(this.dataset.clientId), this.dataset.clientName)" style="color:white; background:#ff9800; border:none; padding:5px 10px; border-radius:6px; cursor:pointer;" title="Redefinir Senha do Cliente"><i class="fas fa-key"></i></button>';
                    let deleteBtn = '';
                    if (currentUser.role === 'admin') {
                        deleteBtn = '<button type="button" data-client-id="' + cid + '" data-client-name="' + esc(cname) + '" onclick="excluirCliente(Number(this.dataset.clientId), this.dataset.clientName)" class="btn" style="background-color:#dc3545; color:white; padding:5px 10px; border-radius:6px; border:none; cursor:pointer; font-size:13px; font-weight:bold; width:auto;" title="Excluir Cliente Permanentemente"><i class="fas fa-trash"></i></button>';
                    }
                    actionBtn = '<div style="display:flex; justify-content:center; gap:5px; align-items:center; flex-wrap:wrap;">' + toggleBtn + resetBtn + deleteBtn + '</div>';
                } else {
                    actionBtn = '<span style="color:#999; font-size:12px;">🔒 Restrito</span>';
                }

                const statusBadge = activeFlag
                    ? '<span style="background:#d4edda; color:#155724; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:bold;">Ativo</span>'
                    : '<span style="background:#f8d7da; color:#721c24; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:bold;">Inativo</span>';

                const rawPic = String(c.profile_pic || '').trim();
                let imgUrl = '';
                if (rawPic && rawPic !== 'default.png' && !rawPic.includes('ui-avatars')) {
                    imgUrl = /^https?:\/\//i.test(rawPic) ? rawPic : '/uploads/' + rawPic.replace(/\\/g, '/').split('/').pop();
                }
                const fallbackAvatar = '<div style="width:32px; height:32px; border-radius:50%; background:#0b4da2; color:#d4af37; display:flex; align-items:center; justify-content:center; font-weight:bold; font-size:13px; margin:0 auto; border:1px solid #d4af37;">' + esc(initials) + '</div>';
                const photoHtml = imgUrl
                    ? '<img src="' + esc(imgUrl) + '" data-initials="' + esc(initials) + '" alt="" onerror="var d=document.createElement(\'div\');d.textContent=this.dataset.initials||\'?\';d.style.cssText=\'width:32px;height:32px;border-radius:50%;background:#0b4da2;color:#d4af37;display:flex;align-items:center;justify-content:center;font-weight:bold;font-size:13px;margin:0 auto;border:1px solid #d4af37;\';this.replaceWith(d);" style="width:32px; height:32px; border-radius:50%; object-fit:cover; border:1px solid #ddd;">'
                    : fallbackAvatar;

                let dataCadastro = '-';
                if (c.created_at) {
                    const dt = new Date(c.created_at);
                    dataCadastro = isNaN(dt.getTime()) ? '-' : dt.toLocaleDateString('pt-BR');
                }

                htmlBuffer += '<tr style="border-bottom:1px solid #eee; text-align:center;">'
                    + '<td data-label="Foto" style="padding:10px;">' + photoHtml + '</td>'
                    + '<td data-label="Nome" style="text-align:left; font-weight:bold;">' + esc(cname) + '</td>'
                    + '<td data-label="Email">' + esc(c.email || '-') + '</td>'
                    + '<td data-label="Telefone">' + esc(c.phone || '-') + '</td>'
                    + '<td data-label="País">' + esc(c.country || 'BR') + '</td>'
                    + '<td data-label="Cadastro" style="font-weight:bold; color:#555;">' + esc(dataCadastro) + '</td>'
                    + '<td data-label="Status">' + statusBadge + '</td>'
                    + '<td data-label="Ações">' + actionBtn + '</td>'
                    + '</tr>';
                renderizados++;
            }

            if (totalValidos > limit) {
                htmlBuffer += '<tr><td colspan="8" style="text-align:center; padding:20px;">'
                    + '<button type="button" onclick="loadMoreClients()" style="background:#00b1ea; color:white; border:none; padding:10px 20px; border-radius:8px; cursor:pointer; font-weight:bold; width:100%; max-width:300px;">'
                    + '<i class="fas fa-chevron-down"></i> Mostrar mais clientes...</button></td></tr>';
            }
            if (renderizados === 0) {
                tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:20px; color:#64748b;">Nenhum cliente cadastrado.</td></tr>';
            } else {
                tbody.innerHTML = htmlBuffer;
            }
            if (typeof makeTablesResponsive === 'function') makeTablesResponsive();
        }
    } catch (error) {
        console.error("Erro ao carregar clientes:", error);
        const tbody = document.getElementById('clients-list');
        if(tbody) tbody.innerHTML = '<tr><td colspan="8" align="center" style="color:red;">Erro ao buscar clientes.</td></tr>';
    }
}

// Função auxiliar para carregar mais clientes
function loadMoreClients() {
    clientsLimit += 50;
    loadClients();
}
async function toggleClient(id, active) { await fetch('/api/clients/toggle', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,active})}); loadClients(); }

async function openBoxModal() { document.getElementById('box-modal').classList.remove('hidden'); loadClientsBox(); }
async function loadClientsBox() { const res = await fetch('/api/clients'); const list = await res.json(); const sel = document.getElementById('box-client-select'); sel.innerHTML='<option value="">Selecione...</option>'; list.forEach(c => sel.innerHTML += `<option value="${c.id}">${c.name}</option>`); }
async function loadClientOrdersInBox(cid) { 
    const sel = document.getElementById('box-order-select'); 
    const loteInput = document.getElementById('box-lote'); 

    if(!cid) { 
        sel.disabled=true; 
        if(loteInput) loteInput.value = ''; 
        return; 
    } 

    const res = await fetch(`/api/orders/by-client/${cid}`); 
    const list = await res.json(); 
    sel.innerHTML='<option value="">Selecione...</option>'; 
    
    list.forEach(o => {
        const loteDaEncomenda = o.lote || 'Sem Lote';
        sel.innerHTML += `<option value="${o.id}" data-desc="${o.description}" data-lote="${loteDaEncomenda}">${o.code}</option>`;
    }); 
    
    sel.disabled=false; 

    // 🚀 A NOVA MÁGICA: Caçador de Lotes!
    if (list.length > 0 && loteInput) {
        // Ele procura na lista do cliente alguma encomenda que já tenha um Lote de verdade
        const encomendaComLote = list.find(o => o.lote && o.lote !== 'Sem Lote' && o.lote.trim() !== '');
        
        if (encomendaComLote) {
            loteInput.value = encomendaComLote.lote; // Achou! Puxa o lote.
        } else {
            loteInput.value = list[0].lote || 'Sem Lote'; // Não achou nenhuma, bota o padrão.
        }
    } else if (loteInput) {
        loteInput.value = 'Sem Lote';
    }
}

function autoFillBoxData(sel) { 
    // Preenche os produtos
    document.getElementById('box-products').value = sel.options[sel.selectedIndex].getAttribute('data-desc') || ''; 
    
    // MÁGICA 2: Preenche o lote automaticamente!
    const loteBoxInput = document.getElementById('box-lote');
    if (loteBoxInput) {
        loteBoxInput.value = sel.options[sel.selectedIndex].getAttribute('data-lote') || '';
    }
}
function autoFillBoxData(sel) { document.getElementById('box-products').value = sel.options[sel.selectedIndex].getAttribute('data-desc') || ''; }

// ==============================================================
// 2. FUNÇÃO LOAD ORDERS ATUALIZADA (COM LAZY LOADING E VELOCIDADE)
// ==============================================================
window.todasEncomendas = []; // Guarda os dados na memória (não na tela)
window.limiteEncomendas = 50; // Quantidade inicial para carregar rápido

async function loadOrders() {
    if (!currentUser) return;
    const tbody = document.getElementById('orders-list') || document.getElementById('client-orders-list');
    if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell" style="text-align:center; padding:18px;">Carregando encomendas... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/orders');
        if (res.status === 401) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Sessão expirada</strong>Faça login novamente para ver suas encomendas.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div></td></tr>';
            return;
        }
        if (res.status === 429) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e clique em atualizar.<br><button type="button" onclick="loadOrders()">Tentar novamente</button></div></td></tr>';
            return;
        }
        if (!res.ok) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Não foi possível carregar as encomendas</strong>Erro ' + Number(res.status) + ' no servidor.<br><button type="button" onclick="loadOrders()">Tentar novamente</button></div></td></tr>';
            return;
        }
        const list = await res.json();
        if (!Array.isArray(list)) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Resposta inesperada do servidor</strong>Tente atualizar em instantes.<br><button type="button" onclick="loadOrders()">Tentar novamente</button></div></td></tr>';
            return;
        }

        window.todasEncomendas = list;
        window.limiteEncomendas = 50;

        const dashCount = document.getElementById('dash-orders-count');
        if (dashCount) dashCount.innerText = list.length;

        atualizarFiltroLotes();
        renderizarTabelaEncomendas();

        if (currentUser.role === 'client') updateClientNotifications(list);
    } catch (error) {
        console.error('Erro ao carregar encomendas:', error);
        if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadOrders()">Tentar novamente</button></div></td></tr>';
    }
}
// ==============================================================
// FUNÇÃO MÁGICA: CRIA O FILTRO DE LOTES AUTOMATICAMENTE
// ==============================================================
function atualizarFiltroLotes() {
    const select = document.getElementById('filter-envio');
    if (!select) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const lista = Array.isArray(window.todasEncomendas) ? window.todasEncomendas : [];
    const loteAtual = select.value;
    const lotesUnicos = [...new Set(lista.map(o => o.lote || 'Sem Lote'))].sort();
    let html = '<option value="Todos">📦 Todos os Envios</option>';
    lotesUnicos.forEach(lote => {
        html += '<option value="' + esc(lote) + '">✈️ ' + esc(lote) + '</option>';
    });
    select.innerHTML = html;
    if (lotesUnicos.includes(loteAtual) || loteAtual === 'Todos') {
        select.value = loteAtual;
    }
}
// --------------------------------------------------------------
// FUNÇÃO TURBO: DESENHA A TABELA SEM TRAVAR O NAVEGADOR
// --------------------------------------------------------------
function renderizarTabelaEncomendas() {
    const tbody = document.getElementById('orders-list') ||
                  document.getElementById('client-orders-list') ||
                  document.querySelector('.data-table tbody');
    if (!tbody) return;

    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const lista = Array.isArray(window.todasEncomendas) ? window.todasEncomendas : [];
    const isClient = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client');

    if (lista.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state"><strong>Nenhuma encomenda encontrada</strong>Quando suas encomendas forem cadastradas, elas aparecerão aqui.</div></td></tr>';
        return;
    }

    const selectFiltro = document.getElementById('filter-envio');
    const loteEscolhido = selectFiltro ? selectFiltro.value : 'Todos';
    let encomendasFiltradas = lista;
    if (loteEscolhido !== 'Todos') {
        encomendasFiltradas = encomendasFiltradas.filter(o => (o.lote || 'Sem Lote') === loteEscolhido);
    }
    if (encomendasFiltradas.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="mc-list-state-cell"><div class="mc-list-state"><strong>Nenhuma encomenda neste filtro</strong>Não há registros em ' + esc(loteEscolhido) + '.</div></td></tr>';
        return;
    }

    const encomendasVisiveis = encomendasFiltradas.slice(0, window.limiteEncomendas || 50);
    let htmlDasLinhas = '';
    const toggleBtn = document.getElementById('toggle-orders');

    encomendasVisiveis.forEach(o => {
        if (o.status === 'Entregue' && !isClient && (!toggleBtn || !toggleBtn.checked)) return;

        const oid = Number(o.id) || 0;
        const phone = String(o.client_phone || o.phone || o.whatsapp || '');
        const email = String(o.client_email || o.email || o.mail || '');
        const name = String(o.client_name || o.name || 'Cliente');
        const code = String(o.code || '-');
        const desc = String(o.description || '-');
        const status = String(o.status || '');
        const weightNum = parseFloat(o.weight) || 0;

        const basePrice = parseFloat(o.price) || 0;
        const freightValue = parseFloat(o.freight_amount) || basePrice;
        const nfValue = parseFloat(o.nf_amount) || 0;
        const finalPrice = freightValue + nfValue;
        const priceFmt = finalPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        let statusDisplay;
        if (isClient) {
            statusDisplay = typeof getTimelineHTML === 'function' ? getTimelineHTML(status) : esc(status);
        } else {
            statusDisplay = '<select data-order-id="' + oid + '" data-client-name="' + esc(name) + '" data-order-code="' + esc(code) + '" data-client-phone="' + esc(phone) + '" onchange="checkDeliveryStatus(this, Number(this.dataset.orderId), this.dataset.clientName, this.dataset.orderCode, this.dataset.clientPhone)" style="padding:5px; border-radius:4px; border:1px solid #ccc; font-size:12px; width:100%;">'
                + '<option value="Processando"' + (status === 'Processando' ? ' selected' : '') + '>Processando</option>'
                + '<option value="Recebido"' + (status === 'Recebido' ? ' selected' : '') + '>Recebido na Origem</option>'
                + '<option value="Em Trânsito"' + (status === 'Em Trânsito' ? ' selected' : '') + '>Em Trânsito ✈️</option>'
                + '<option value="Chegou ao Destino"' + (status === 'Chegou ao Destino' ? ' selected' : '') + '>Chegou ao Destino 🏢</option>'
                + '<option value="Pendente Pagamento"' + (status === 'Pendente Pagamento' ? ' selected' : '') + '>Pendente Pagamento</option>'
                + '<option value="Pago"' + (status === 'Pago' ? ' selected' : '') + '>Pago</option>'
                + '<option value="Entregue"' + (status === 'Entregue' ? ' selected' : '') + '>Entregue ✅</option>'
                + '<option value="Avaria"' + (status === 'Avaria' ? ' selected' : '') + '>Avaria ⚠️</option>'
                + '</select>';
        }

        let actions = '-';
        if (!isClient) {
            const whatsappColor = phone ? '#25D366' : '#ccc';
            const emailColor = email ? '#007bff' : '#ccc';
            actions = '<div style="display:flex; gap:5px; justify-content:center;">'
                + '<button type="button" data-phone="' + esc(phone) + '" data-name="' + esc(name) + '" data-code="' + esc(code) + '" data-status="' + esc(status) + '" onclick="sendNotification(\'whatsapp\', this.dataset.phone, this.dataset.name, this.dataset.code, this.dataset.status)" title="WhatsApp" style="background:' + whatsappColor + '; color:white; border:none; width:30px; height:30px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="fab fa-whatsapp"></i></button>'
                + '<button type="button" data-email="' + esc(email) + '" data-name="' + esc(name) + '" data-code="' + esc(code) + '" data-status="' + esc(status) + '" onclick="sendNotification(\'email\', this.dataset.email, this.dataset.name, this.dataset.code, this.dataset.status)" title="Email" style="background:' + emailColor + '; color:white; border:none; width:30px; height:30px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="far fa-envelope"></i></button>'
                + '<button type="button" onclick="editOrder(' + oid + ')" title="Editar" style="background:#ffc107; color:white; border:none; width:30px; height:30px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="fas fa-edit"></i></button>'
                + '<button type="button" onclick="deleteOrder(' + oid + ')" title="Excluir" style="background:#dc3545; color:white; border:none; width:30px; height:30px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="fas fa-trash"></i></button>'
                + '<button type="button" onclick="DeliveryProof.start(' + oid + ', \'damage\')" title="Avaria" style="background:#dc3545; color:white; border:none; width:30px; height:30px; border-radius:50%; margin-left:5px; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="fas fa-exclamation-triangle"></i></button>';
            if (o.delivery_proof) {
                actions += '<button type="button" data-proof="' + esc(o.delivery_proof) + '" onclick="DeliveryProof.view(this.dataset.proof)" title="Ver Foto" style="background:#6f42c1; color:white; border:none; width:30px; height:30px; border-radius:50%; margin-left:5px; cursor:pointer; display:flex; align-items:center; justify-content:center;"><i class="fas fa-camera"></i></button>';
            }
            actions += '<button type="button" data-code="' + esc(code) + '" data-name="' + esc(name) + '" data-weight="' + esc(String(o.weight || '')) + '" data-desc="' + esc(desc) + '" onclick="printLabel(this.dataset.code, this.dataset.name, this.dataset.weight, this.dataset.desc)" title="Etiqueta" style="background:#6c757d; color:white; border:none; width:30px; height:30px; border-radius:50%; margin-left:5px; cursor:pointer;"><i class="fas fa-print"></i></button></div>';
        } else {
            if (status === 'Pendente Pagamento' || status === 'Pendente') {
                if (Number(o.pending_invoice_count) === 1 && o.pending_invoice_id) {
                    const invAmt = parseFloat(o.pending_invoice_amount) || finalPrice;
                    actions = '<button type="button" class="mc-ord-btn-pay btn-pay-pulse" data-inv-id="' + esc(o.pending_invoice_id) + '" data-inv-desc="' + esc(desc !== '-' ? desc : ('Encomenda ' + code)) + '" data-inv-amount="' + esc(String(invAmt)) + '" onclick="openPaymentModal(this.dataset.invId, this.dataset.invDesc, this.dataset.invAmount)"><i class="fas fa-qrcode"></i> Pagar</button>';
                } else {
                    actions = '<button type="button" class="mc-ord-btn-pay" onclick="showSection(\'billing-view\')"><i class="fas fa-file-invoice-dollar"></i> Ver Fatura</button>';
                }
            } else if (status === 'Pago') {
                actions = '<span style="color:#059669; font-weight:700; display:inline-flex; align-items:center; gap:5px;"><i class="fas fa-check-circle"></i> Pago</span>';
            } else if ((status === 'Entregue' || status === 'Avaria') && Number(o.has_proof_image) === 1) {
                actions = '<button type="button" class="mc-ord-btn-detail" data-code="' + esc(code) + '" onclick="viewDeliveryPhoto(this.dataset.code)" style="color:#6f42c1; border-color:#6f42c1;"><i class="fas fa-camera"></i> Ver Comprovante</button>';
            } else {
                actions = '<button type="button" class="mc-ord-btn-detail" data-detail="' + esc('Encomenda ' + code + ' | ' + desc + ' | Valor: R$ ' + priceFmt) + '" onclick="alert(this.dataset.detail)">Detalhes</button>';
            }
        }

        const checkboxHtml = !isClient
            ? '<td style="text-align:center;"><input type="checkbox" class="order-checkbox" value="' + oid + '" onclick="updateBulkCounter()"></td>'
            : '';
        const clientCellHtml = !isClient
            ? '<td data-label="Cliente">' + esc(name) + '</td>'
            : '<td style="display:none;">' + esc(name) + '</td>';

        htmlDasLinhas += '<tr style="border-bottom:1px solid #eee;">'
            + checkboxHtml
            + '<td data-label="Código" style="padding:12px;"><strong>' + esc(code) + '</strong></td>'
            + clientCellHtml
            + '<td data-label="Descrição">' + esc(desc) + '</td>'
            + '<td data-label="Peso">' + weightNum.toFixed(2) + ' Kg</td>'
            + '<td data-label="Valor" style="font-weight:bold; color:#059669;">R$ ' + priceFmt + '</td>'
            + '<td data-label="Status" class="mc-ord-status-cell" style="padding:10px 5px;">' + statusDisplay + '</td>'
            + '<td data-label="Ações" class="mc-list-actions-cell" style="text-align:center;">' + actions + '</td>'
            + '</tr>';
    });

    // Se ainda tem mais para mostrar, adiciona o botão mágico de carregar mais
    if (window.todasEncomendas.length > window.limiteEncomendas) {
        htmlDasLinhas += `
        <tr>
            <td colspan="9" style="text-align:center; padding: 15px;">
                <button onclick="carregarMaisEncomendas()" style="background:#0b4da2; color:white; font-weight:bold; padding:10px 20px; border-radius:5px; border:none; cursor:pointer; width: 100%; max-width: 300px;">
                    Carregar Mais Encomendas ⬇️
                </button>
            </td>
        </tr>`;
    }

    // A mágica acontece aqui: Desenha TUDO de uma única vez!
    tbody.innerHTML = htmlDasLinhas;
    
    if(typeof makeTablesResponsive === 'function') makeTablesResponsive();
}

// --------------------------------------------------------------
// FUNÇÃO DO BOTÃO "CARREGAR MAIS"
// --------------------------------------------------------------
function carregarMaisEncomendas() {
    window.limiteEncomendas += 50; // Aumenta de 50 em 50
    renderizarTabelaEncomendas(); // Redesenha a tabela ultra-rápido
}
function toggleOrderForm() { const f = document.getElementById('new-order-form'); f.classList.toggle('hidden'); if(!f.classList.contains('hidden')) loadClients(); }
async function updateOrderStatus(id, status) { await fetch('/api/orders/update', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,status})}); loadOrders(); }
// --- ATUALIZAR PERFIL (COM FOTO E ATUALIZAÇÃO NO INÍCIO) ---
async function updateProfile() {
    const fileInput = document.getElementById('profile-upload');
    const nameInput = document.getElementById('profile-name');
    const emailInput = document.getElementById('profile-email');
    const phoneInput = document.getElementById('profile-phone');
    if (!nameInput || !emailInput || !phoneInput) return;

    const nameVal = nameInput.value.trim();
    const emailVal = emailInput.value.trim();
    const phoneVal = phoneInput.value.trim();
    if (!nameVal || !emailVal) {
        return alert('Nome e e-mail são obrigatórios.');
    }

    const btn = document.querySelector('#profile-view button');
    const oldHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Salvando...'; btn.disabled = true; }

    const formData = new FormData();
    formData.append('name', nameVal);
    formData.append('email', emailVal);
    formData.append('phone', phoneVal);
    if (fileInput && fileInput.files && fileInput.files.length > 0) {
        formData.append('profile_pic', fileInput.files[0]);
    }

    try {
        const response = await fetch('/api/user/update', { method: 'POST', body: formData });
        const result = await response.json().catch(() => null);

        if (response.status === 401) {
            alert('Sua sessão expirou. Faça login novamente.');
            window.location.href = '/';
            return;
        }
        if (response.status === 429) {
            alert('Muitas tentativas seguidas. Aguarde alguns segundos e tente novamente.');
            return;
        }
        if (!response.ok || !result || !result.success) {
            alert('Erro: ' + ((result && (result.message || result.msg)) || ('Falha ao salvar (Erro ' + response.status + ').')));
            return;
        }

        if (window.currentUser) {
            window.currentUser.name = nameVal;
            window.currentUser.email = emailVal;
            window.currentUser.phone = phoneVal;
            if (result.newProfilePic) window.currentUser.profile_pic = result.newProfilePic;
        }
        const welcomeMsg = document.getElementById('welcome-msg');
        if (welcomeMsg && nameVal) welcomeMsg.innerText = 'Olá, ' + nameVal.split(/\s+/)[0] + '!';

        const rawUrl = result.newProfilePicUrl || (result.newProfilePic ? '/uploads/' + String(result.newProfilePic).replace(/\\/g, '/').split('/').pop() : '');
        if (rawUrl && /^(\/uploads\/|https?:\/\/)/i.test(rawUrl)) {
            const newImgSrc = rawUrl + '?v=' + Date.now();
            const imgDisplay = document.getElementById('profile-img-display');
            if (imgDisplay) imgDisplay.src = newImgSrc;
            const vipImg = document.getElementById('vip-profile-img');
            if (vipImg) vipImg.src = newImgSrc;
        }
        alert('✅ Perfil atualizado com sucesso!');
    } catch (error) {
        console.error(error);
        alert('Erro de conexão.');
    } finally {
        if (btn) { btn.innerHTML = oldHtml; btn.disabled = false; }
    }
}
// --- VARIÁVEIS GLOBAIS DE VÍDEO ---
let currentFacingMode = 'environment'; // Começa com a câmera traseira

// 1. Habilita o botão apenas se selecionar cliente
function checkVideoPermission() {
    const sel = document.getElementById('video-client-select');
    const btn = document.getElementById('btn-open-fullscreen');
    const btnNative = document.getElementById('btn-native-video');
    if(sel && btn) {
        btn.disabled = !sel.value;
        if(sel.value) {
            btn.innerHTML = '<i class="fas fa-camera"></i> ABRIR CÂMERA';
            btn.style.background = '#28a745';
        } else {
            btn.innerHTML = 'Selecione uma encomenda acima';
            btn.style.background = '#2c3e50';
        }
    }
}

// 2. Abre o Modo Tela Cheia
async function openFullscreenCamera() {
    const overlay = document.getElementById('fullscreen-camera-overlay');
    overlay.classList.remove('hidden'); // Mostra a div preta
    overlay.style.display = 'flex'; // Garante o display flex
    
    // Reseta UI
    document.getElementById('record-ui').classList.remove('hidden');
    document.getElementById('upload-ui').classList.add('hidden');
    document.getElementById('camera-feed').style.display = 'block';
    document.getElementById('video-preview').style.display = 'none';
    
    await startCamera(currentFacingMode);
}

function closeFullscreenCamera() {
    // Esconde a sobreposição
    const overlay = document.getElementById('fullscreen-camera-overlay');
    if (overlay) overlay.classList.add('hidden');

    // Para o vídeo (stream) para economizar bateria/processamento
    const video = document.getElementById('camera-feed');
    if (video && video.srcObject) {
        const tracks = video.srcObject.getTracks();
        tracks.forEach(track => track.stop());
        video.srcObject = null;
    }

    // Reseta variaveis globais corretamente
    currentBlob = null;
    mediaRecorder = null;
    recordedChunks = [];
    if (typeof recInterval !== 'undefined') clearInterval(recInterval);

    // Reseta visual dos botões (UI) com segurança
    const recordUI = document.getElementById('record-ui');
    const uploadUI = document.getElementById('upload-ui');
    const preview = document.getElementById('video-preview');
    const cameraFeed = document.getElementById('camera-feed');
    const timer = document.getElementById('recording-timer');

    if(recordUI) recordUI.classList.remove('hidden');
    if(uploadUI) uploadUI.classList.add('hidden');
    if(preview) {
        preview.style.display = 'none';
        preview.src = '';
    }
    if(cameraFeed) cameraFeed.style.display = 'block';
    if(timer) {
        timer.classList.add('hidden');
        timer.innerText = "00:00";
    }

    // Reseta botões de gravar
    const btnStart = document.getElementById('btn-start-rec');
    const btnStop = document.getElementById('btn-stop-rec');
    
    if(btnStart) btnStart.classList.remove('hidden');
    if(btnStop) btnStop.classList.add('hidden');
}

window.adminVideoLimit = window.adminVideoLimit || 20;
window.clientVideoLimit = window.clientVideoLimit || 20;

// Gerenciador de Player Único na Memória (Facade Pattern — evita travamento no iPhone/Android)
function releaseActiveVideoPlayers(exceptContainer) {
    document.querySelectorAll('.lite-video-slot video').forEach(v => {
        const slot = v.closest('.lite-video-slot');
        if (exceptContainer && slot === exceptContainer) return;
        try { v.pause(); } catch (_) {}
        try {
            v.removeAttribute('src');
            v.innerHTML = '';
            v.load();
        } catch (_) {}
        if (slot && slot.dataset.posterHtml) {
            slot.innerHTML = slot.dataset.posterHtml;
        }
    });
}

function playLiteVideo(slotId, url, ext) {
    const slot = document.getElementById(slotId);
    if (!slot) return;

    if (!slot.dataset.posterHtml) {
        slot.dataset.posterHtml = slot.innerHTML;
    }

    // Libera qualquer outro player ativo na memória antes de abrir este
    releaseActiveVideoPlayers(slot);

    const safeExt = (ext === 'webm') ? 'webm' : 'mp4';
    slot.innerHTML = `
        <video controls autoplay playsinline webkit-playsinline preload="metadata" style="width:100%; border-radius:8px; background:#000; aspect-ratio:16/9; display:block;">
            <source src="${url}" type="video/${safeExt}">
            Seu navegador não suporta vídeos.
        </video>
    `;
}

function openAdminVideoModal(url, titleText) {
    releaseActiveVideoPlayers(null);
    let modal = document.getElementById('admin-lite-video-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'admin-lite-video-modal';
        modal.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.88); z-index:10050; display:flex; align-items:center; justify-content:center; padding:16px;';
        modal.innerHTML = `
            <div style="background:#0f172a; border:1px solid #334155; border-radius:14px; max-width:540px; width:100%; overflow:hidden; box-shadow:0 20px 45px rgba(0,0,0,0.6);">
                <div style="display:flex; justify-content:space-between; align-items:center; padding:12px 16px; background:#1e293b; color:#fff;">
                    <strong id="admin-lite-video-title" style="font-size:14px; color:#f5c518;">🎥 Vídeo da Encomenda</strong>
                    <button onclick="closeAdminVideoModal()" style="background:none; border:none; color:#fff; font-size:24px; cursor:pointer; line-height:1;">&times;</button>
                </div>
                <div id="admin-lite-video-body" style="background:#000; padding:0;"></div>
                <div style="padding:10px 16px; display:flex; justify-content:space-between; align-items:center; background:#1e293b;">
                    <a id="admin-lite-video-dl" href="#" download class="btn" style="background:#059669; color:#fff; padding:6px 12px; border-radius:6px; font-size:12px; text-decoration:none; font-weight:700;">
                        <i class="fas fa-download"></i> Baixar MP4
                    </a>
                    <button onclick="closeAdminVideoModal()" class="btn" style="background:#475569; color:#fff; padding:6px 14px; border-radius:6px; font-size:12px; border:none; cursor:pointer;">Fechar</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    }

    const titleEl = document.getElementById('admin-lite-video-title');
    const bodyEl = document.getElementById('admin-lite-video-body');
    const dlEl = document.getElementById('admin-lite-video-dl');
    if (titleEl) titleEl.textContent = titleText || '🎥 Vídeo da Encomenda';
    if (dlEl) dlEl.href = url;
    if (bodyEl) {
        bodyEl.innerHTML = `
            <video id="admin-modal-player" controls autoplay playsinline webkit-playsinline preload="metadata" style="width:100%; max-height:72vh; display:block; background:#000;">
                <source src="${url}" type="video/mp4">
            </video>
        `;
    }
    modal.style.display = 'flex';
}

function closeAdminVideoModal() {
    const modal = document.getElementById('admin-lite-video-modal');
    const player = document.getElementById('admin-modal-player');
    if (player) {
        try { player.pause(); } catch (_) {}
        try {
            player.removeAttribute('src');
            player.innerHTML = '';
            player.load();
        } catch (_) {}
    }
    if (modal) modal.style.display = 'none';
}

async function startCamera(facingMode = 'environment') {
    const video = document.getElementById('camera-feed');
    if (!video) return;

    if (currentStream) {
        try {
            currentStream.getTracks().forEach(track => track.stop());
        } catch (_) {}
        currentStream = null;
    }

    video.setAttribute('playsinline', 'true');
    video.setAttribute('webkit-playsinline', 'true');
    video.muted = true;

    // Captura otimizada em 480p @ 24fps para baixo consumo de RAM e upload instantâneo
    const attempts = [
        {
            video: {
                facingMode: { ideal: facingMode },
                width: { ideal: 854, max: 1280 },
                height: { ideal: 480, max: 720 },
                frameRate: { ideal: 24, max: 30 }
            },
            audio: { echoCancellation: true, noiseSuppression: true }
        },
        {
            video: { facingMode: facingMode },
            audio: true
        },
        {
            video: { width: { ideal: 854 }, height: { ideal: 480 } },
            audio: false
        },
        {
            video: true,
            audio: false
        }
    ];

    let stream = null;
    let lastError = null;

    for (const constraints of attempts) {
        try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            if (stream) break;
        } catch (err) {
            lastError = err;
        }
    }

    if (!stream) {
        console.error('Erro detalhado da câmera:', lastError);
        alert('⚠️ Não foi possível abrir a câmera ao vivo neste navegador. Use o botão "CÂMERA DO CELULAR / GALERIA" ao lado.');
        return;
    }

    currentStream = stream;
    video.srcObject = stream;
    try {
        await video.play();
        console.log('✅ Câmera iniciada em modo econômico (480p/24fps)!');
    } catch (playErr) {
        console.warn('Aviso ao iniciar reprodução da câmera:', playErr);
    }
}

function switchCamera() {
    currentFacingMode = (currentFacingMode === 'environment') ? 'user' : 'environment';
    startCamera(currentFacingMode);
}

function triggerNativeVideoCapture() {
    const clientSelect = document.getElementById('video-client-select');
    if (!clientSelect || !clientSelect.value) {
        return alert('⚠️ Selecione primeiro a encomenda/cliente antes de gravar ou escolher o vídeo.');
    }
    const input = document.getElementById('native-video-input');
    if (input) {
        input.value = '';
        input.click();
    }
}

function handleNativeVideoSelected(event) {
    const file = event.target && event.target.files && event.target.files[0];
    if (!file || file.size === 0) return;

    currentBlob = file;
    recordedMimeType = file.type || 'video/mp4';

    const overlay = document.getElementById('fullscreen-camera-overlay');
    const feedEl = document.getElementById('camera-feed');
    const previewEl = document.getElementById('video-preview');
    const recordUi = document.getElementById('record-ui');
    const uploadUi = document.getElementById('upload-ui');

    if (overlay) overlay.classList.remove('hidden');
    if (feedEl) feedEl.style.display = 'none';
    if (recordUi) recordUi.classList.add('hidden');
    if (uploadUi) uploadUi.classList.remove('hidden');

    if (previewEl) {
        if (previewEl.src && previewEl.src.startsWith('blob:')) {
            try { URL.revokeObjectURL(previewEl.src); } catch (_) {}
        }
        const videoURL = URL.createObjectURL(file);
        previewEl.setAttribute('playsinline', 'true');
        previewEl.setAttribute('webkit-playsinline', 'true');
        previewEl.src = videoURL;
        previewEl.style.display = 'block';
    }
}

let recInterval;
let recSeconds = 0;
let recordedMimeType = 'video/webm';

function startRecording() {
    if (!currentStream) {
        return alert('⚠️ A câmera ainda não está pronta. Aguarde um segundo e tente novamente.');
    }
    recordedChunks = [];

    const hasAudio = currentStream.getAudioTracks().length > 0;
    const isApple = /iPad|iPhone|iPod|Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document;

    const candidateTypes = isApple
        ? (hasAudio ? ['video/mp4', 'video/webm'] : ['video/mp4', 'video/webm'])
        : (hasAudio
            ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm']
            : ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']);

    let chosenType = '';
    if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
        for (const t of candidateTypes) {
            if (MediaRecorder.isTypeSupported(t)) {
                chosenType = t;
                break;
            }
        }
    }

    const recorderOptions = {
        videoBitsPerSecond: 850000,
        ...(hasAudio ? { audioBitsPerSecond: 64000 } : {}),
        ...(chosenType ? { mimeType: chosenType } : {})
    };

    try {
        mediaRecorder = new MediaRecorder(currentStream, recorderOptions);
        recordedMimeType = mediaRecorder.mimeType || chosenType || (isApple ? 'video/mp4' : 'video/webm');
    } catch (e) {
        mediaRecorder = chosenType
            ? new MediaRecorder(currentStream, { mimeType: chosenType })
            : new MediaRecorder(currentStream);
        recordedMimeType = mediaRecorder.mimeType || chosenType || (isApple ? 'video/mp4' : 'video/webm');
    }

    mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
            recordedChunks.push(event.data);
        }
    };

    mediaRecorder.onstop = () => {
        const finalType = recordedMimeType || (isApple ? 'video/mp4' : 'video/webm');
        const blobResult = new Blob(recordedChunks, { type: finalType });

        // Libera o hardware da câmera imediatamente para economizar RAM
        if (currentStream) {
            try {
                currentStream.getTracks().forEach(t => t.stop());
            } catch (_) {}
            currentStream = null;
        }

        if (!blobResult || blobResult.size === 0) {
            alert('⚠️ A gravação ficou muito curta (0 bytes). Grave por pelo menos 2 segundos.');
            retakeVideo();
            return;
        }

        currentBlob = blobResult;

        const previewEl = document.getElementById('video-preview');
        if (previewEl) {
            if (previewEl.src && previewEl.src.startsWith('blob:')) {
                try { URL.revokeObjectURL(previewEl.src); } catch (_) {}
            }
            const videoURL = URL.createObjectURL(currentBlob);
            previewEl.setAttribute('playsinline', 'true');
            previewEl.setAttribute('webkit-playsinline', 'true');
            // Sem previewEl.load() em Blob URL para evitar ERR_REQUEST_RANGE_NOT_SATISFIABLE
            previewEl.src = videoURL;
            previewEl.style.display = 'block';
        }

        const feedEl = document.getElementById('camera-feed');
        if (feedEl) feedEl.style.display = 'none';

        const recUi = document.getElementById('record-ui');
        const upUi = document.getElementById('upload-ui');
        if (recUi) recUi.classList.add('hidden');
        if (upUi) upUi.classList.remove('hidden');
    };

    if (isApple) {
        mediaRecorder.start();
    } else {
        mediaRecorder.start(1000);
    }

    const timerEl = document.getElementById('recording-timer');
    if (timerEl) {
        timerEl.classList.remove('hidden');
        recSeconds = 0;
        timerEl.innerText = '● 00:00';
    }

    if (typeof recInterval !== 'undefined') clearInterval(recInterval);

    recInterval = setInterval(() => {
        recSeconds++;
        const m = Math.floor(recSeconds / 60).toString().padStart(2, '0');
        const s = (recSeconds % 60).toString().padStart(2, '0');
        if (timerEl) timerEl.innerText = `● ${m}:${s}`;
    }, 1000);

    const btnStart = document.getElementById('btn-start-rec');
    const btnStop = document.getElementById('btn-stop-rec');
    if (btnStart) btnStart.classList.add('hidden');
    if (btnStop) btnStop.classList.remove('hidden');
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        try {
            if (typeof mediaRecorder.requestData === 'function') {
                mediaRecorder.requestData();
            }
        } catch (_) {}
        mediaRecorder.stop();
    }
    const btnStart = document.getElementById('btn-start-rec');
    const btnStop = document.getElementById('btn-stop-rec');
    const timerEl = document.getElementById('recording-timer');
    if (btnStart) btnStart.classList.remove('hidden');
    if (btnStop) btnStop.classList.add('hidden');
    if (timerEl) timerEl.classList.add('hidden');

    if (typeof recInterval !== 'undefined') {
        clearInterval(recInterval);
    }
}

function discardVideo() {
    currentBlob = null;
    recordedChunks = [];
    const previewEl = document.getElementById('video-preview');
    if (previewEl) {
        try { previewEl.pause(); } catch (_) {}
        if (previewEl.src && previewEl.src.startsWith('blob:')) {
            try { URL.revokeObjectURL(previewEl.src); } catch (_) {}
        }
        previewEl.removeAttribute('src');
        previewEl.style.display = 'none';
    }
    const feedEl = document.getElementById('camera-feed');
    if (feedEl) feedEl.style.display = 'block';

    const recUi = document.getElementById('record-ui');
    const upUi = document.getElementById('upload-ui');
    if (recUi) recUi.classList.remove('hidden');
    if (upUi) upUi.classList.add('hidden');
}

function retakeVideo() {
    discardVideo();
    startCamera(currentFacingMode);
}

function openFullscreenCamera() {
    releaseActiveVideoPlayers(null);
    const overlay = document.getElementById('fullscreen-camera-overlay');
    if (overlay) overlay.classList.remove('hidden');
    discardVideo();
    startCamera(currentFacingMode);
}

function closeFullscreenCamera() {
    if (typeof recInterval !== 'undefined') clearInterval(recInterval);
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        try { mediaRecorder.stop(); } catch (_) {}
    }
    if (currentStream) {
        try {
            currentStream.getTracks().forEach(t => t.stop());
        } catch (_) {}
        currentStream = null;
    }
    discardVideo();
    const overlay = document.getElementById('fullscreen-camera-overlay');
    if (overlay) overlay.classList.add('hidden');
}

function filterVideoClients() {
    const input = document.getElementById('video-client-search');
    const select = document.getElementById('video-client-select');
    if (!input || !select) return;
    const term = input.value.toLowerCase().trim();
    Array.from(select.options).forEach((opt, idx) => {
        if (idx === 0) return;
        const txt = (opt.text || '').toLowerCase();
        opt.style.display = txt.includes(term) ? '' : 'none';
    });
}

function checkVideoPermission() {
    const sel = document.getElementById('video-client-select');
    const btn = document.getElementById('btn-open-fullscreen');
    const btnNative = document.getElementById('btn-native-video');
    const infoDesc = document.getElementById('info-desc');
    if (!sel) return;

    const opt = sel.options[sel.selectedIndex];
    if (sel.value && opt) {
        if (btn) btn.disabled = false;
        if (btnNative) btnNative.disabled = false;
        if (infoDesc) infoDesc.innerText = opt.getAttribute('data-desc') || opt.text || '-';
    } else {
        if (btn) btn.disabled = true;
        if (btnNative) btnNative.disabled = true;
        if (infoDesc) infoDesc.innerText = '-';
    }
}

async function loadOrdersForVideo() {
    const sel = document.getElementById('video-client-select');
    if (!sel) return;

    sel.innerHTML = '<option value="">Carregando encomendas...</option>';
    try {
        const res = await fetch('/api/orders');
        if (!res.ok) throw new Error('Falha ao buscar encomendas');
        const orders = await res.json();

        sel.innerHTML = '<option value="">Selecione a encomenda / cliente...</option>';
        orders.forEach(o => {
            const clientId = o.client_id || o.user_id || '';
            const code = o.code || ('#' + o.id);
            const clientName = o.client_name || o.name || 'Cliente';
            const desc = o.description || 'Encomenda Internacional';
            const lote = o.lote ? ` [${o.lote}]` : '';
            if (!clientId) return;

            const opt = document.createElement('option');
            opt.value = clientId;
            opt.setAttribute('data-code', code);
            opt.setAttribute('data-desc', `${code} - ${desc}`);
            opt.textContent = `${code} | ${clientName} — ${desc}${lote}`;
            sel.appendChild(opt);
        });
    } catch (error) {
        console.error('Erro ao carregar encomendas para vídeo:', error);
        sel.innerHTML = '<option value="">Erro ao carregar lista</option>';
    }
}

async function confirmUpload() {
    if (!currentBlob || currentBlob.size === 0) {
        return alert('⚠️ Nenhum vídeo válido gravado. Tente gravar novamente.');
    }

    const clientSelect = document.getElementById('video-client-select');
    const clientId = clientSelect ? clientSelect.value : null;
    const selectedOption = clientSelect ? clientSelect.options[clientSelect.selectedIndex] : null;
    const orderCode = selectedOption ? selectedOption.getAttribute('data-code') : null;

    if (!clientId) {
        return alert('⚠️ Selecione um Cliente/Encomenda na lista antes de enviar!');
    }

    const descEl = document.getElementById('info-desc');
    const descText = (descEl && descEl.innerText && descEl.innerText !== '-') ? descEl.innerText : 'Vídeo de Conferência';

    const rawType = String(currentBlob.type || recordedMimeType || '').toLowerCase();
    const videoExt = rawType.includes('mp4') || rawType.includes('quicktime') ? 'mp4' : 'webm';
    const fileName = currentBlob.name || `rec-${Date.now()}.${videoExt}`;

    const formData = new FormData();
    formData.append('client_id', clientId);
    formData.append('order_code', orderCode || '');
    formData.append('description', descText);
    formData.append('video', currentBlob, fileName);

    const btn = document.querySelector('#upload-ui .btn-primary') || document.getElementById('btn-confirm-upload');
    const oldHtml = btn ? btn.innerHTML : 'Enviar Vídeo 🚀';
    if (btn) {
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
        btn.disabled = true;
    }

    try {
        const res = await fetch('/api/videos/upload', {
            method: 'POST',
            body: formData
        });

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
            const text = await res.text();
            console.error('Resposta inesperada do servidor:', text);
            throw new Error('Falha na resposta do servidor. Tente novamente.');
        }

        const data = await res.json();
        if (!data.success) {
            throw new Error(data.msg || 'Erro ao salvar vídeo.');
        }

        alert('✅ Vídeo enviado com sucesso! O cliente já recebeu no WhatsApp, no Gmail e no painel.');

        if (currentUser && currentUser.role !== 'client') {
            if (typeof loadAdminVideos === 'function') loadAdminVideos();
        } else {
            if (typeof loadClientVideos === 'function') loadClientVideos();
        }

        closeFullscreenCamera();
    } catch (e) {
        console.error('Erro no envio do vídeo:', e);
        alert('❌ Falha no envio: ' + e.message);
    } finally {
        if (btn) {
            btn.innerHTML = oldHtml;
            btn.disabled = false;
        }
    }
}

function loadMoreAdminVideos() {
    window.adminVideoLimit += 25;
    loadAdminVideos();
}

function loadMoreClientVideos() {
    window.clientVideoLimit += 20;
    loadClientVideos();
}

async function loadAdminVideos() {
    const tbody = document.getElementById('admin-video-list');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Carregando vídeos... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/videos/list');
        const list = await res.json();

        if (!Array.isArray(list) || list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Nenhum vídeo encontrado.</td></tr>';
            return;
        }

        const filterSelect = document.getElementById('video-lot-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : '';

        if (filterSelect) {
            const todosOsLotes = list.map(v => v.lote || v.shipment_id || 'Sem Lote');
            const lotesUnicos = [...new Set(todosOsLotes)];

            let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
            lotesUnicos.sort().forEach(l => {
                htmlFiltro += `<option value="${l}">✈️ ${l}</option>`;
            });

            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === '') {
                filterSelect.value = loteSelecionado;
            }
        }

        let htmlBuffer = '';
        let renderizados = 0;
        let totalValidos = 0;

        for (let i = 0; i < list.length; i++) {
            const v = list[i];
            const loteDesteVideo = v.lote || v.shipment_id || 'Sem Lote';
            if (loteSelecionado !== '' && String(loteDesteVideo) !== String(loteSelecionado)) continue;

            totalValidos++;
            if (renderizados >= window.adminVideoLimit) continue;

            const safeTitle = String(v.description || ('Vídeo #' + v.id)).replace(/'/g, "\'");
            htmlBuffer += `
                <tr>
                    <td style="text-align: center; padding: 15px; border-bottom: 1px solid #eee;">
                        <input type="checkbox" class="video-checkbox" value="${v.id}" data-filename="${v.filename}" onchange="checkVideoSelection()" style="transform: scale(1.3); cursor: pointer; accent-color: #dc3545;">
                    </td>
                    <td style="font-weight:bold; color:#0b4da2; padding: 15px; border-bottom: 1px solid #eee;">${v.id}</td>
                    <td style="padding: 15px; border-bottom: 1px solid #eee;">${v.client_name || 'Desconhecido'}</td>
                    <td style="padding: 15px; border-bottom: 1px solid #eee;">${formatDate(v.created_at)}</td>
                    <td style="padding: 15px; border-bottom: 1px solid #eee;">
                        <div style="display: flex; gap: 8px; justify-content: flex-start;">
                            <button type="button" onclick="openAdminVideoModal('/uploads/videos/${v.filename}', '${safeTitle}')"
                                    style="background-color: #0b4da2; color: #f5c518; border: none; padding: 6px 12px; cursor: pointer; border-radius: 4px; font-size: 13px; font-weight: bold; display: inline-flex; align-items: center; gap: 5px; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
                                <i class="fas fa-play"></i> Ver
                            </button>
                            <button type="button" onclick="deleteVideo(${v.id}, '${v.filename}')"
                                    style="background-color: #dc3545; color: white; border: none; padding: 6px 12px; cursor: pointer; border-radius: 4px; font-size: 13px; font-weight: bold; display: inline-flex; align-items: center; gap: 5px; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
            renderizados++;
        }

        if (totalValidos > window.adminVideoLimit) {
            htmlBuffer += `
            <tr>
                <td colspan="5" style="text-align:center; padding: 16px;">
                    <button onclick="loadMoreAdminVideos()" style="background:#00b1ea; color:white; border:none; padding:10px 20px; border-radius:6px; cursor:pointer; font-weight:bold;">
                        <i class="fas fa-chevron-down"></i> Mostrar vídeos antigos...
                    </button>
                </td>
            </tr>`;
        }

        tbody.innerHTML = htmlBuffer || '<tr><td colspan="5" style="text-align:center;">Nenhum vídeo encontrado neste filtro.</td></tr>';
    } catch (error) {
        console.error('Erro ao carregar vídeos admin:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:red;">Erro ao carregar lista de vídeos.</td></tr>';
    }
}

window.mcSetVideoTab = function(tab) {
    window.mcVideoTab = tab || 'active';
    window.verHistoricoCompleto = (window.mcVideoTab === 'all');
    if (Array.isArray(window._mcVidCache)) {
        mcRenderClientVideos(window._mcVidCache, window._mcVidLot || '');
    } else {
        loadClientVideos(window._mcVidLot || '');
    }
};

function mcRenderClientVideos(allVideos, loteFiltro) {
    const grid = document.getElementById('client-video-grid');
    if (!grid) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    let scoped = Array.isArray(allVideos) ? allVideos.slice() : [];
    if (loteFiltro && loteFiltro !== '') {
        scoped = scoped.filter(v => (v.lote || v.order_code || 'Sem Lote') === loteFiltro);
    }

    const isDeliv = (v) => String((v && v.status) || '').toLowerCase().trim() === 'entregue';
    const activeCount = scoped.filter(v => !isDeliv(v)).length;
    const delivCount = scoped.filter(v => isDeliv(v)).length;
    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt('mc-vid-count-active', String(activeCount));
    setTxt('mc-vid-count-delivered', String(delivCount));
    setTxt('mc-vid-count-all', String(scoped.length));

    const hasTabs = Boolean(document.getElementById('mc-vid-tabs'));
    if (typeof window.mcVideoTab === 'undefined') {
        window.mcVideoTab = window.verHistoricoCompleto ? 'all' : 'active';
    }
    const activeTab = hasTabs ? window.mcVideoTab : (window.verHistoricoCompleto ? 'all' : 'active');
    if (hasTabs) {
        document.querySelectorAll('.mc-vid-tab').forEach(btn => {
            const on = btn.getAttribute('data-vid-tab') === activeTab;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
    }

    let list = scoped;
    if (activeTab === 'active') list = scoped.filter(v => !isDeliv(v));
    else if (activeTab === 'delivered') list = scoped.filter(v => isDeliv(v));

    if (list.length === 0) {
        const goDeliv = (hasTabs && activeTab === 'active' && delivCount > 0)
            ? '<br><button type="button" onclick="mcSetVideoTab(\'delivered\')">Ver ' + delivCount + ' vídeo(s) de entregas concluídas</button>'
            : '';
        const msg = (activeTab === 'active' && delivCount > 0)
            ? 'Nenhum vídeo em andamento agora.'
            : (activeTab === 'delivered' ? 'Nenhum vídeo de entrega concluída ainda.' : 'Nenhum vídeo disponível' + (loteFiltro ? ' para este envio.' : ' no momento.'));
        grid.innerHTML = '<div class="mc-vid-state"><strong>Nada por aqui</strong>' + esc(msg) + goDeliv + '</div>';
        return;
    }

    const limit = Number(window.clientVideoLimit) || 12;
    const visible = list.slice(0, limit);
    let htmlBuffer = visible.map(v => {
        const vidId = Number(v.id) || 0;
        const dt = new Date(v.created_at);
        const dateStr = isNaN(dt.getTime()) ? '-' : dt.toLocaleDateString('pt-BR');
        const descRaw = String(v.description || 'Vídeo de Conferência');
        const rawFname = String(v.filename || '');
        const safeFname = rawFname.replace(/\\/g, '/').split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '');
        const ext = (safeFname.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
        const slotId = 'lite-vid-slot-' + vidId;
        const videoUrl = safeFname ? ('/uploads/videos/' + encodeURIComponent(safeFname)) : '';

        const playerHtml = videoUrl
            ? '<div id="' + esc(slotId) + '" class="lite-video-slot" data-slot="' + esc(slotId) + '" data-url="' + esc(videoUrl) + '" data-ext="' + esc(ext) + '" onclick="playLiteVideo(this.dataset.slot, this.dataset.url, this.dataset.ext)" style="width:100%; aspect-ratio:16/9; border-radius:10px; background:linear-gradient(135deg,#0f172a,#1e3a8a); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; cursor:pointer; position:relative; overflow:hidden;">'
                + '<div style="width:54px; height:54px; border-radius:50%; background:rgba(245,197,24,.95); color:#0b4da2; display:flex; align-items:center; justify-content:center; font-size:20px; box-shadow:0 4px 14px rgba(0,0,0,.35);"><i class="fas fa-play" style="margin-left:3px;"></i></div>'
                + '<span style="color:#fff; font-size:12px; font-weight:700; letter-spacing:.3px;">TOQUE PARA ASSISTIR</span></div>'
            : '<div class="mc-vid-state" style="padding:18px;">Arquivo de vídeo indisponível.</div>';

        const dlHtml = videoUrl
            ? '<a href="' + esc(videoUrl) + '" download="video-' + vidId + '.' + esc(ext) + '" class="mc-vid-dl"><i class="fas fa-download"></i> Baixar</a>'
            : '';

        return '<div class="video-card mc-vid-item">'
            + '<div style="margin-bottom:10px; font-weight:700; color:#0b4da2; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="' + esc(descRaw) + '">📦 ' + esc(descRaw) + '</div>'
            + playerHtml
            + '<div style="margin-top:10px; display:flex; justify-content:space-between; align-items:center; gap:8px;">'
            + '<span style="font-size:12px; color:#64748b;">📅 ' + esc(dateStr) + '</span>'
            + dlHtml
            + '</div></div>';
    }).join('');

    if (list.length > limit) {
        htmlBuffer += '<div style="grid-column:1 / -1; display:flex; justify-content:center; padding:12px 0;">'
            + '<button type="button" onclick="loadMoreClientVideos()" style="background:#0284c7; color:#fff; border:none; padding:10px 20px; border-radius:10px; cursor:pointer; font-weight:700; width:100%; max-width:300px;">'
            + '<i class="fas fa-chevron-down"></i> Mostrar vídeos antigos...</button></div>';
    }

    grid.innerHTML = htmlBuffer;
}

async function loadClientVideos(loteFiltro = '') {
    const grid = document.getElementById('client-video-grid');
    if (!grid) return;
    window._mcVidLot = loteFiltro || '';

    grid.innerHTML = '<div class="mc-vid-state">Carregando seus vídeos... <i class="fas fa-spinner fa-spin"></i></div>';

    try {
        const res = await fetch('/api/videos/list');
        if (res.status === 401) {
            grid.innerHTML = '<div class="mc-vid-state error"><strong>Sessão expirada</strong>Faça login novamente para ver seus vídeos.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div>';
            return;
        }
        if (res.status === 429) {
            grid.innerHTML = '<div class="mc-vid-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e tente atualizar.<br><button type="button" onclick="loadClientVideos(window._mcVidLot || \'\')">Tentar novamente</button></div>';
            return;
        }
        if (!res.ok) {
            grid.innerHTML = '<div class="mc-vid-state error"><strong>Não foi possível carregar os vídeos</strong>Erro ' + Number(res.status) + ' no servidor.<br><button type="button" onclick="loadClientVideos(window._mcVidLot || \'\')">Tentar novamente</button></div>';
            return;
        }
        const list = await res.json();
        window._mcVidCache = Array.isArray(list) ? list : [];
        mcRenderClientVideos(window._mcVidCache, window._mcVidLot);
    } catch (error) {
        console.error('Erro ao carregar vídeos:', error);
        grid.innerHTML = '<div class="mc-vid-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadClientVideos(window._mcVidLot || \'\')">Tentar novamente</button></div>';
    }
}

// Função auxiliar para Cliente ver mais vídeos
function loadMoreClientVideos() {
    clientVideoLimit += 50;
    loadClientVideos();
}
// --- FUNÇÃO DE PESQUISA GLOBAL ---
function searchTable(inputId, tableBodyId) {
    const input = document.getElementById(inputId);
    const filter = input.value.toLowerCase();
    
    const tbody = document.getElementById(tableBodyId);
    const rows = tbody.getElementsByTagName('tr');

    for (let i = 0; i < rows.length; i++) {
        const rowText = rows[i].innerText.toLowerCase();
        if (rowText.includes(filter)) {
            rows[i].style.display = "";
        } else {
            rows[i].style.display = "none";
        }
    }
}

// --- RESPONSIVIDADE: CORRIGIDA E COMPLETADA ---
function makeTablesResponsive() {
    const tables = document.querySelectorAll('.data-table');
    
    tables.forEach(table => {
        const headers = table.querySelectorAll('thead th');
        const rows = table.querySelectorAll('tbody tr');

        rows.forEach(row => {
            const cells = row.querySelectorAll('td');
            cells.forEach((cell, index) => {
                if (headers[index]) {
                    // Pega o texto do cabeçalho e coloca no atributo
                    cell.setAttribute('data-label', headers[index].innerText);
                }
            });
        });
    });
}
function sendNotification(type, contact, name, code, status) {
    if(!contact || contact === 'undefined' || contact === 'null') {
        return alert("Erro: Contato não cadastrado para este cliente.");
    }

    const message = `Olá *${name}*! 👋\n\nPassando para informar sobre sua encomenda *${code}* na Mané Cargo.\n\n📦 *Novo Status:* ${status.toUpperCase()}\n\nAcesse nosso painel para mais detalhes.\nObrigado!`;

    if (type === 'whatsapp') {
        // Limpa o numero deixando apenas digitos
        let cleanPhone = contact.replace(/\D/g, '');
        const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
        window.open(url, '_blank');
    
    } else if (type === 'email') {
        // Abre o app de email do celular/pc
        const subject = `📦 Atualização: ${code}`;
        const url = `mailto:${contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
        window.open(url, '_blank');
    }
}

async function updateOrderStatus(id, status, name, code, phone) {
    // 1. Confirmação
    if(!confirm(`Deseja alterar o status para: ${status}?`)) return;

    try {
        // 2. Envia para o servidor (que vai disparar o E-MAIL automático)
        await fetch('/api/orders/update', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({id, status})
        });
        
        // 3. Pergunta sobre o WhatsApp (Manual mas facilitado)
        if(phone && confirm(`Status salvo! 💾\n\nDeseja avisar o cliente no WhatsApp agora?`)) {
            sendNotification('whatsapp', phone, name, code, status);
        }
        
        loadOrders(); // Recarrega a tabela

    } catch (error) {
        console.error(error);
        alert("Erro ao atualizar status.");
    }
}

// --- FUNÇÕES PARA ABRIR E FECHAR MODAIS ---

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        // Isso aqui anula o display: none que colocamos no HTML
        modal.style.display = 'flex'; 
        // Remove a classe hidden caso ela exista
        modal.classList.remove('hidden');
    } else {
        console.error("Modal não encontrado: " + modalId);
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        // Volta a esconder
        modal.style.display = 'none';
    }
}
// ==========================================
// FILTRO DO HISTÓRICO DE VÍDEOS ENVIADOS
// ==========================================
function filterVideoHistory() {
    // Pega o texto digitado na busca
    const input = document.getElementById("search-video-history");
    const filter = input.value.toLowerCase().trim();
    
    // Pega o corpo da tabela onde estão os vídeos
    const tbody = document.getElementById("admin-video-list");
    
    // Pega todas as linhas (<tr>) dentro dessa tabela
    const trs = tbody.getElementsByTagName("tr");

    // Passa por todas as linhas uma por uma
    for (let i = 0; i < trs.length; i++) {
        // Pega todo o texto que existe dentro dessa linha (ID, Nome, Data, etc)
        const rowText = trs[i].textContent || trs[i].innerText;
        
        // Se o texto da linha contiver o que foi digitado, mostra a linha
        if (rowText.toLowerCase().indexOf(filter) > -1) {
            trs[i].style.display = "";
        } else {
            // Se não contiver, esconde a linha
            trs[i].style.display = "none";
        }
    }
}
// Update the existing openBoxModal to use the new generic openModal
async function openBoxModal() {
    // Ensure the ID matches your HTML ('modal-box')
    openModal('modal-box'); 
    loadClientsBox(); 
}

// Close modal when clicking outside
window.onclick = function(event) {
    if (event.target.classList.contains('modal-overlay')) {
        event.target.classList.remove('active');
    }
}
async function loadClientsForBilling() {
    const sel = document.getElementById('bill-client-select');
    if(!sel) return;
    
    // Tira o "Carregando..." na hora e prepara o seletor
    sel.innerHTML = '<option value="">Buscando clientes...</option>';

    try {
        // Busca a lista de clientes
        const res = await fetch('/api/clients');
        const list = await res.json();

        let clientesComCobranca = [];
        
        // Tenta buscar faturas. Se der erro, ele pula pro catch interno e segue a vida.
        try {
            const resInv = await fetch('/api/invoices/list'); 
            if (resInv.ok) {
                const invList = await resInv.json();
                clientesComCobranca = invList
                    .filter(i => {
                        const s = (i.status || '').toLowerCase();
                        return !['pago','paid','approved','cancel'].some(st => s.includes(st));
                    })
                    .map(i => String(i.client_id));
            }
        } catch(e) { 
            console.warn("Aviso: Ignorando checagem de faturas pendentes."); 
        }

        // Limpa o select e preenche com os clientes reais
        let html = '<option value="">Selecione o Cliente...</option>';
        list.forEach(c => {
            let aviso = clientesComCobranca.includes(String(c.id)) ? ' 💰 [PENDENTE]' : '';
            html += `<option value="${c.id}" data-email="${c.email}">${c.name}${aviso}</option>`;
        });
        
        sel.innerHTML = html;

    } catch (error) {
        console.error("Erro ao carregar clientes:", error);
        sel.innerHTML = '<option value="">Erro ao carregar lista</option>';
    }
}

// 2. Quando seleciona cliente, busca os BOXES dele
async function loadClientBoxesForBilling(clientId) {
    const boxSel = document.getElementById('bill-box-select');
    if(!boxSel) return;

    boxSel.innerHTML = '<option value="">Carregando...</option>';
    boxSel.disabled = true;

    if(!clientId) {
        boxSel.innerHTML = '<option value="">Selecione o Cliente Primeiro...</option>';
        return;
    }

    try {
        const res = await fetch('/api/boxes'); 
        const allBoxes = await res.json();
        
        // Filtra boxes do cliente
        const clientBoxes = allBoxes.filter(b => b.client_id == clientId);

        boxSel.innerHTML = '<option value="">Selecione o Box...</option>';

        clientBoxes.forEach(b => {
            // Guarda peso e descrição nos atributos para calcular preço
            const weight = b.order_weight || 0; 
            
            // 👇 O PORTEIRO DAS ENCOMENDAS (AGORA USANDO A LETRA 'b' CORRETA) 👇
            const statusBox = String(b.status || '').toLowerCase();
            
            // 👇 A MÁGICA CORRIGIDA: O Administrador vê sempre tudo! Só esconde se for CLIENTE. 👇
if (currentUser && currentUser.role === 'client' && !window.verHistoricoCompleto) {
    boxes = boxes.filter(b => String(b.order_status).toLowerCase() !== 'entregue' && String(b.status).toLowerCase() !== 'entregue');
}
// 👆 ------------------------------------------ 👆

            const desc = b.products || `Box ${b.box_code}`;
            boxSel.innerHTML += `<option value="${b.id}" data-weight="${weight}" data-desc="${desc}">
                ${b.box_code} (${weight} Kg)
            </option>`;
        });

        boxSel.disabled = false; // Destrava a caixa para você poder clicar!
    } catch (err) {
        console.error("Erro ao carregar boxes:", err);
        boxSel.innerHTML = '<option value="">Erro ao carregar boxes</option>';
    }
}

// 3. Calcula o Valor APENAS DO FRETE (Peso * Preço Global)
function calculateBillAmount(selectElement) {
    const option = selectElement.options[selectElement.selectedIndex];
    const weight = parseFloat(option.getAttribute('data-weight')) || 0;
    
    // Usa o preço global carregado no inicio do dashboard
    const totalFrete = (weight * globalPricePerKg).toFixed(2);
    
    // ATENÇÃO AQUI: Agora ele preenche o campo de FRETE, e não o total final
    document.getElementById('bill-freight-amount').value = totalFrete;
    
    // Chama a função abaixo para somar o frete com a nota fiscal
    updateTotalAmount();
}

// Função auxiliar nova para atualizar o Total (Frete + NF)
function updateTotalAmount() {
    const freightAmount = parseFloat(document.getElementById('bill-freight-amount').value) || 0;
    const nfAmount = parseFloat(document.getElementById('bill-nf-amount').value) || 0;
    const total = freightAmount + nfAmount;
    document.getElementById('bill-amount').value = total.toFixed(2);
}

// 4. Criar a Fatura
async function createInvoice(e) {
    e.preventDefault();
    
    const clientSelect = document.getElementById('bill-client-select');
    const boxSelect = document.getElementById('bill-box-select');

    // --- NOVIDADE: A TRAVA DE SEGURANÇA NO FINANCEIRO! ---
    const clienteTexto = clientSelect.options[clientSelect.selectedIndex].text;
    if (clienteTexto.includes('💰')) {
        const confirmarDuplicata = confirm("⚠️ ATENÇÃO: Este cliente já possui uma cobrança pendente! Tem certeza que deseja gerar OUTRA cobrança para ele?");
        if (!confirmarDuplicata) return; // Cancela se o admin disser não
    }
    // -----------------------------------------------------
    
    const data = {
        client_id: clientSelect.value,
        email: clientSelect.options[clientSelect.selectedIndex].getAttribute('data-email'),
        box_id: boxSelect.value,
        description: boxSelect.options[boxSelect.selectedIndex].getAttribute('data-desc'),
        amount: document.getElementById('bill-amount').value, // O Total final
        nf_amount: document.getElementById('bill-nf-amount').value, // O Valor da NF separado
        freight_amount: document.getElementById('bill-freight-amount').value // O Valor do Frete separado
    };

    if(!confirm(`Gerar cobrança de R$ ${data.amount} para este cliente?`)) return;

    const btn = e.target.querySelector('button');
    const originalText = btn.innerHTML;
    btn.innerHTML = "Gerando Pix...";
    btn.disabled = true;

    try {
        const res = await fetch('/api/invoices/create', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        const json = await res.json();
        
        if(json.success) {
            alert("✅ Cobrança Gerada! O cliente já pode ver no painel dele.");
            loadInvoices(); // Atualiza tabela
            e.target.reset();
            
            // Limpa o campo de busca que acabamos de criar
            if(document.getElementById('bill-client-search')) document.getElementById('bill-client-search').value = '';
        } else {
            alert("Erro: " + json.msg);
        }
    } catch(err) {
        alert("Erro de conexão.");
    }
    
    btn.innerHTML = originalText;
    btn.disabled = false;
}

// 6. Verificar Status no Mercado Pago (Sincronização)
async function checkInvoiceStatus(mpId, localId) {
    const res = await fetch('/api/invoices/check-status', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ mp_payment_id: mpId, invoice_id: localId })
    });
    const json = await res.json();
    if(json.success) {
        if(json.status === 'approved') alert("Pagamento Confirmado!");
        else alert("Ainda consta como: " + json.status);
        loadInvoices();
    }
}

async function deleteInvoice(id) {
    if(!confirm("Apagar esta cobrança?")) return;
    await fetch('/api/invoices/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id}) });
    loadInvoices();
}


// ==========================================
// CICÍ COBRANDO DADOS DO RECEBEDOR (COM MEMÓRIA PROFUNDA)
// ==========================================
async function checkMissingReceiverInfo(clientId) {
    if(!clientId) return;

    try {
        const res = await fetch('/api/boxes'); 
        const allBoxes = await res.json();
        const clientBoxes = allBoxes.filter(b => b.client_id == clientId);
        
        const missingInfoBoxes = clientBoxes.filter(b => !b.receiver_name || !b.ticket_number);
        
        // 🧠 MEMÓRIA PROFUNDA DA CICÍ: Usa sessionStorage para não pedir os dados de Bissau repetidamente
        if (missingInfoBoxes.length > 0 && sessionStorage.getItem('ciciJaAvisouBox') !== 'sim') {
            sessionStorage.setItem('ciciJaAvisouBox', 'sim'); // Grava na memória!
            
            setTimeout(() => {
                showSection('box-view'); 
                
                setTimeout(() => {
                    CiciTour.focarElemento('#box-table-body', `📦 Atenção! Você precisa me dizer quem vai retirar a sua encomenda lá em Bissau.<br><br>Olhe para onde a seta está apontando, clique em <b>"Informar Recebedor"</b> e preencha o Nome e o Número do Bilhete do seu familiar.`);
                    
                    const overlay = document.getElementById('cici-overlay');
                    if (overlay) overlay.onclick = () => CiciTour.limparFoco('#box-table-body');
                }, 500);

            }, 4000); 
        }
    } catch(err) {
        console.error("Erro ao verificar recebedores: ", err);
    }
}
// ==========================================
// ABRIR MODAL DE PAGAMENTO (PIX MANUAL) - ATUALIZADO
// ==========================================
function openPaymentModal(orderId, description, amount) {
    // 🌟 SALVA O ID DA FATURA NA MEMÓRIA DO CELULAR PARA O AUTO-ENVIO DO BANCO
    localStorage.setItem('fatura_pendente_id', orderId);

    // 1. Mostra o modal na tela
    document.getElementById('modal-payment').style.display = 'block';

    // 2. Preenche os valores ocultos
    let valorNumerico = limparValor(amount);
    document.getElementById('pay-order-id').value = orderId;
    document.getElementById('pay-amount').value = valorNumerico; 

    // 3. Formata o texto bonito (Ex: Fatura #12 - R$ 50,00)
    let valorParaExibir = valorNumerico.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    document.getElementById('pay-desc').innerText = `${description} - ${valorParaExibir}`;
    
    // 4. Limpa o input de arquivo
    const fileInput = document.getElementById('pix-file-input');
    if(fileInput) fileInput.value = '';
    
    // 5. Restaura o botão de enviar (caso tenha ficado travado em "Enviando...")
    const lblFile = document.getElementById('mc-file-label');
    if (lblFile) lblFile.innerText = 'Selecionar comprovante';
    const btnSubmit = document.getElementById('btn-auto-submit-pix');
    if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<i class="fas fa-paper-plane"></i> Enviar';
        btnSubmit.onclick = () => submitPixReceipt();
    }
    togglePixKey('cora');
    setTimeout(() => {
        if (typeof CiciTour !== 'undefined') {
            CiciTour.focarElemento('#btn-auto-submit-pix', '💸 <b>Passo 1:</b> Copie a chave acima e pague no app do banco.<br><br><b>Passo 2:</b> Selecione a foto do comprovante e clique em <b>Enviar</b>.');
            const botaoAnexar = document.getElementById('btn-auto-submit-pix');
            if (botaoAnexar) {
                botaoAnexar.onclick = () => {
                    CiciTour.limparFoco('#btn-auto-submit-pix');
                    const inputEl = document.getElementById('pix-file-input');
                    if (!inputEl || !inputEl.files || !inputEl.files[0]) {
                        if (inputEl) inputEl.click();
                        return;
                    }
                    submitPixReceipt();
                };
            }
        }
    }, 500);
}
// ==========================================
// FECHAR MODAL DE PAGAMENTO - ATUALIZADO COM CICÍ
// ==========================================
function closePaymentModal() {
    // Esconde o modal
    document.getElementById('modal-payment').style.display = 'none';
    
    // Limpa o campo de arquivo para a próxima vez que abrir
    const fileInput = document.getElementById('pix-file-input');
    if(fileInput) fileInput.value = '';
    
    // 5. Restaura o botão de enviar (caso tenha ficado travado em "Enviando...")
    const btnSubmit = document.getElementById('btn-auto-submit-pix');
    if(btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<i class="fas fa-camera"></i> ANEXAR E ENVIAR';
    }

    // ✨ LIMPEZA DA CICÍ ✨
    // Se o cliente clicar no "X" para fechar o modal, nós limpamos a tela escura e a seta
    if (typeof CiciTour !== 'undefined') {
        CiciTour.limparFoco('#pix-file-input');
    }
}
// Função robusta para limpar dinheiro (aceita "R$ 4", "R$ 4,00" e "1.200,50")
function limparValor(valor) {
    if (!valor) return 0;
    
    // Converte para string para garantir
    let str = valor.toString();

    // 1. Remove "R$", espaços e qualquer letra
    str = str.replace(/[^\d.,]/g, '');

    // 2. Lógica para diferenciar milhar de decimal
    // Se tiver ponto E vírgula (ex: 1.200,50), remove o ponto
    if (str.includes('.') && str.includes(',')) {
        str = str.replace(/\./g, ''); 
    }
    
    // 3. Troca vírgula por ponto (para o JavaScript entender)
    str = str.replace(',', '.');

    // 4. Converte para float
    let numero = parseFloat(str);

    // Se der NaN, retorna 0
    return isNaN(numero) ? 0 : numero;
}

async function recoverPassword() {
    // 1. Pergunta o e-mail ao usuário
    const email = prompt("🔒 RECUPERAÇÃO DE SENHA\n\nDigite seu E-mail ou Celular cadastrado:");
    
    if (!email) return; // Se cancelar, para aqui

    // 2. Envia para o servidor verificar (usando a Role atual selecionada nos botões)
    try {
        const res = await fetch('/api/recover-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email, role: currentRole }) 
        });

        const data = await res.json();

        if (data.success) {
            alert("✅ " + data.msg);
        } else {
            alert("❌ " + data.msg);
        }
    } catch (error) {
        console.error(error);
        alert("Erro ao tentar recuperar senha. Verifique sua conexão.");
    }
}
// --- LÓGICA DO MODAL DE RECUPERAÇÃO ---

function openRecoverModal() {
    document.getElementById('modal-recover').classList.remove('hidden');
    document.getElementById('recover-input').value = ''; // Limpa o campo
    document.getElementById('recover-input').focus(); // Foca no campo
}

function closeRecoverModal() {
    document.getElementById('modal-recover').classList.add('hidden');
}

// Fecha o modal se clicar fora da caixinha branca
document.getElementById('modal-recover')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-recover') {
        closeRecoverModal();
    }
});

async function sendRecoveryRequest() {
    const inputVal = document.getElementById('recover-input').value;
    const btn = document.getElementById('btn-send-recover');

    if (!inputVal) {
        alert("⚠️ Por favor, digite seu e-mail ou telefone.");
        return;
    }

    // Muda botão para carregando
    const originalText = btn.innerText;
    btn.innerText = "Verificando...";
    btn.disabled = true;

    try {
        // Envia para o backend (mantendo a role selecionada: cliente ou admin)
        const res = await fetch('/api/recover-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: inputVal, role: currentRole }) 
        });

        const data = await res.json();

        if (data.success) {
            alert("✅ Sucesso!\n" + data.msg);
            closeRecoverModal();
        } else {
            alert("❌ Erro: " + data.msg);
        }

    } catch (err) {
        console.error(err);
        alert("Erro de conexão com o servidor.");
    }

    // Restaura o botão
    btn.innerText = originalText;
    btn.disabled = false;
}
// ==============================================================
// FUNÇÃO HISTORY ATUALIZADA (SUPER RÁPIDA)
// ==============================================================
async function loadHistory() {
    const tbody = document.getElementById('history-list');
    if (!tbody) return;

    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const isClient = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client');
    const thClient = document.getElementById('hist-col-client');
    if (thClient) thClient.style.display = isClient ? 'none' : 'table-cell';

    tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell" style="text-align:center; padding:18px;">Carregando histórico... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/history');
        if (res.status === 401) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Sessão expirada</strong>Faça login novamente para ver seu histórico.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div></td></tr>';
            return;
        }
        if (res.status === 429) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e tente atualizar.<br><button type="button" onclick="loadHistory()">Tentar novamente</button></div></td></tr>';
            return;
        }
        if (!res.ok) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Não foi possível carregar o histórico</strong>Erro ' + Number(res.status) + ' no servidor.<br><button type="button" onclick="loadHistory()">Tentar novamente</button></div></td></tr>';
            return;
        }
        const list = await res.json();
        if (!Array.isArray(list) || list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell"><div class="mc-list-state"><strong>Nenhum registro encontrado</strong>Suas movimentações aparecerão aqui.</div></td></tr>';
            return;
        }

        const listLimitada = list.slice(0, 100);
        let htmlDasLinhas = listLimitada.map(item => {
            const dt = new Date(item.created_at);
            const dateStr = isNaN(dt.getTime()) ? '-' : dt.toLocaleDateString('pt-BR');
            const safeStatus = String(item.status || '');
            const statusClass = 'status-' + safeStatus.replace(/[^a-zA-Z0-9_-]/g, '');
            const clientCellHtml = isClient ? '' : '<td data-label="Cliente">' + esc(item.client_name || 'Desconhecido') + '</td>';
            const conteudo = item.description || item.products || 'Sem descrição';
            return '<tr>'
                + '<td data-label="Data">' + esc(dateStr) + '</td>'
                + '<td data-label="Código" style="font-weight:bold; color:#0b4da2;">' + esc(item.code || '-') + '</td>'
                + clientCellHtml
                + '<td data-label="Descrição">' + esc(conteudo) + '</td>'
                + '<td data-label="Status"><span class="status-badge ' + statusClass + '">' + esc(safeStatus) + '</span></td>'
                + '</tr>';
        }).join('');

        if (list.length > 100) {
            htmlDasLinhas += '<tr><td colspan="5" class="mc-list-state-cell" style="text-align:center; padding:15px; color:#64748b; font-size:12px;">Mostrando os 100 registros mais recentes...</td></tr>';
        }
        tbody.innerHTML = htmlDasLinhas;
    } catch (err) {
        console.error('Erro histórico:', err);
        tbody.innerHTML = '<tr><td colspan="5" class="mc-list-state-cell"><div class="mc-list-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadHistory()">Tentar novamente</button></div></td></tr>';
    }
}
// Função de filtro para o Histórico
function filterHistory() {
    searchTable('history-search', 'history-list');
}
// ============================================================
// LÓGICA DE ETIQUETAS (LABELS) CORRIGIDA E COMPLETA (COM FILTRO DE LOTE)
// ============================================================
let labelsLimit = 50;

// PREENCHE A CAIXA DE LOTES NA ABA ETIQUETAS
async function loadLabelLots() {
    const select = document.getElementById('label-lot-filter');
    if (!select) return;
    try {
        const res = await fetch('/api/shipments/list'); // Puxa os embarques
        const lots = await res.json();
        
        let html = '<option value="">📦 Todos os Envios/Lotes</option>';
        lots.forEach(lot => {
            html += `<option value="${lot.id}">✈️ ${lot.code} - ${lot.type}</option>`;
        });
        select.innerHTML = html;
    } catch(e) {
        console.error("Erro ao carregar lotes para etiquetas:", e);
    }
}

// Carrega os lotes automaticamente ao abrir a página
document.addEventListener('DOMContentLoaded', () => {
    loadLabelLots();
});

// ============================================================
// LÓGICA DE ETIQUETAS (LABELS) COM FILTRO DE LOTE DINÂMICO E OCULTAÇÃO DE IMPRESSAS
// ============================================================

// ============================================================
// LÓGICA DE ETIQUETAS (LABELS) COM FILTRO DE LOTE E OCULTAÇÃO DE IMPRESSAS
// ============================================================

async function loadLabels() {
    const tbody = document.getElementById('labels-list');
    if (!tbody) return; 

    tbody.innerHTML = '<tr><td colspan="6" align="center">Carregando etiquetas... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        // Busca as Caixas e Encomendas
        const escLabel = (v) => (typeof mcEscHtml === 'function')
            ? mcEscHtml(v)
            : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const [resBoxes, resOrders] = await Promise.all([
            fetch('/api/boxes'),
            fetch('/api/orders')
        ]);
        if (resBoxes.status === 401 || resOrders.status === 401) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (resBoxes.status === 403 || resOrders.status === 403) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito para carregar etiquetas.</td></tr>';
            return;
        }
        if (resBoxes.status === 429 || resOrders.status === 429) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos.</td></tr>';
            return;
        }
        if (!resBoxes.ok || !resOrders.ok) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Erro ao carregar etiquetas. Tente novamente.</td></tr>';
            return;
        }
        const rawBoxes = await resBoxes.json();
        const rawOrders = await resOrders.json();
        const boxes = Array.isArray(rawBoxes) ? rawBoxes : [];
        const orders = Array.isArray(rawOrders) ? rawOrders : [];

        const filterSelect = document.getElementById('label-lot-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : '';
        if (filterSelect) {
            const lotesCaixas = boxes.map(b => String((b && b.lote) || 'Sem Lote'));
            const lotesOrders = orders.map(o => String((o && o.lote) || 'Sem Lote'));
            const lotesUnicos = [...new Set([...lotesCaixas, ...lotesOrders])].sort();
            let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
            lotesUnicos.forEach(l => {
                htmlFiltro += '<option value="' + escLabel(l) + '">✈️ ' + escLabel(l) + '</option>';
            });
            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === '') {
                filterSelect.value = loteSelecionado;
            }
        }

        boxes.sort((a, b) => (Number(b && b.id) || 0) - (Number(a && a.id) || 0));

        let htmlBuffer = '';
        let renderizados = 0;
        let totalValidos = 0;

        // PARTE 1: MOSTRAR AS CAIXAS (BOXES) PRIMEIRO
        const limitLbl = Number(typeof labelsLimit !== 'undefined' ? labelsLimit : 50) || 50;
        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            if (!box) continue;
            const loteDaCaixa = String(box.lote || 'Sem Lote');
            if (loteSelecionado !== '' && loteDaCaixa !== loteSelecionado) continue;
            if (Number(box.label_printed) === 1) continue;

            totalValidos++;
            if (renderizados >= limitLbl) continue;

            const boxId = Number(box.id) || 0;
            const orderOriginal = orders.find(o => o && o.code === box.order_code) || {};
            const labelData = {
                id: boxId,
                box_code: box.box_code || '',
                code: box.order_code || 'SEM-REF',
                client_name: box.client_name || orderOriginal.client_name || 'Desconhecido',
                client_phone: orderOriginal.client_phone || 'Não informado',
                client_email: orderOriginal.client_email || 'Não informado',
                description: box.products || orderOriginal.description || 'Diversos',
                weight: box.order_weight || orderOriginal.weight || 0
            };
            const jsonStr = escLabel(JSON.stringify(labelData));

            htmlBuffer += '<tr style="background-color:#f4f9ff; border-left:4px solid #00b1ea;">'
                + '<td data-label="Sel."><input type="checkbox" class="label-check" value="box-' + boxId + '" data-obj=\'' + jsonStr + '\'></td>'
                + '<td data-label="Tipo"><span style="background:#0b4da2; color:#fff; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold;">📦 BOX</span></td>'
                + '<td data-label="Código" style="font-weight:bold; color:#d4af37;">' + escLabel(box.box_code || '-') + '</td>'
                + '<td data-label="Cliente">' + escLabel(labelData.client_name) + '<br><span style="font-size:11px; color:#666;">📞 ' + escLabel(labelData.client_phone) + ' | ✉️ ' + escLabel(labelData.client_email) + '</span></td>'
                + '<td data-label="Descrição">' + escLabel(labelData.description) + '</td>'
                + '<td data-label="Peso">' + escLabel(labelData.weight) + ' kg</td>'
                + '</tr>';
            renderizados++;
        }

        // PARTE 2: MOSTRAR AS ENCOMENDAS SOLTAS DEPOIS
        const ordersWithoutBox = orders.filter(o => o && !boxes.some(b => b && b.order_code === o.code));
        ordersWithoutBox.sort((a, b) => (Number(b && b.id) || 0) - (Number(a && a.id) || 0));

        for (let i = 0; i < ordersWithoutBox.length; i++) {
            const order = ordersWithoutBox[i];
            if (!order) continue;
            const loteDaOrder = String(order.lote || 'Sem Lote');
            if (loteSelecionado !== '' && loteDaOrder !== loteSelecionado) continue;
            if (Number(order.label_printed) === 1) continue;

            totalValidos++;
            if (renderizados >= limitLbl) continue;

            const ordId = Number(order.id) || 0;
            const dt = order.created_at ? new Date(order.created_at) : null;
            const date = (dt && !isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-BR') : '-';
            const labelData = {
                id: ordId,
                code: order.code || '',
                box_code: '',
                client_name: order.client_name || 'Desconhecido',
                client_phone: order.client_phone || 'Não informado',
                client_email: order.client_email || 'Não informado',
                description: order.description || '---',
                weight: order.weight || 0
            };
            const orderJson = escLabel(JSON.stringify(labelData));

            htmlBuffer += '<tr>'
                + '<td data-label="Sel."><input type="checkbox" class="label-check" value="ord-' + ordId + '" data-obj=\'' + orderJson + '\'></td>'
                + '<td data-label="Data">' + escLabel(date) + '</td>'
                + '<td data-label="Código" style="font-weight:bold;">' + escLabel(order.code || '-') + '</td>'
                + '<td data-label="Cliente">' + escLabel(labelData.client_name) + '<br><span style="font-size:11px; color:#666;">📞 ' + escLabel(labelData.client_phone) + ' | ✉️ ' + escLabel(labelData.client_email) + '</span></td>'
                + '<td data-label="Descrição">' + escLabel(labelData.description) + '</td>'
                + '<td data-label="Peso">' + escLabel(labelData.weight) + ' kg</td>'
                + '</tr>';
            renderizados++;
        }

        // ADICIONA O BOTÃO "CARREGAR MAIS"
        if (totalValidos > labelsLimit) {
            htmlBuffer += `
            <tr>
                <td colspan="6" style="text-align:center; padding: 20px;">
                    <button onclick="loadMoreLabels()" style="background:#00b1ea; color:white; border:none; padding:10px 20px; border-radius:5px; cursor:pointer; font-weight:bold; width: 100%; max-width: 300px;">
                        <i class="fas fa-chevron-down"></i> Mostrar mais etiquetas...
                    </button>
                </td>
            </tr>`;
        }

        tbody.innerHTML = htmlBuffer;

    } catch (err) {
        console.error("Erro ao carregar etiquetas:", err);
        tbody.innerHTML = '<tr><td colspan="6" align="center" style="color:red;">Erro ao carregar dados. Verifique a conexão com o banco.</td></tr>';
    }
}

function loadMoreLabels() {
    labelsLimit += 50;
    loadLabels();
}

// 2. Selecionar Todos
function toggleAllLabels(source) {
    document.querySelectorAll('.label-check').forEach(c => c.checked = source.checked);
}

// 3. Filtro de pesquisa na tabela
function filterLabels() {
    const term = document.getElementById('label-search').value.toLowerCase();
    document.querySelectorAll('#labels-list tr').forEach(row => {
        row.style.display = row.innerText.toLowerCase().includes(term) ? '' : 'none';
    });
}

// 4. GERAR ETIQUETA EM PDF NATIVO COM CARIMBO DE ALTA DEFINIÇÃO E IMPRESSÃO DIRETA
async function printSelectedLabels() {
    const checked = document.querySelectorAll('.label-check:checked');
    if (checked.length === 0) return alert("Selecione pelo menos uma encomenda.");

    const box = checked[0]; 
    const data = JSON.parse(box.getAttribute('data-obj'));

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    let qtdVolumes = prompt(`Quantas sacolas/volumes tem a encomenda de ${data.client_name}? (Código: ${data.code})`, "1");
    if (qtdVolumes === null) return; 
    qtdVolumes = parseInt(qtdVolumes) || 1; 

    // Salva volumes no banco silenciosamente
    const itemType = box.value.startsWith('box-') ? 'box' : 'order';
    fetch('/api/update-volumes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: data.id, type: itemType, volumes: qtdVolumes })
    }).catch(e => console.error("Erro ao salvar volumes:", e));

    let nomeEscolhido = `Etiqueta_${data.code}.pdf`;
    if (isMobile) {
        nomeEscolhido = prompt("Digite o nome para salvar o PDF da etiqueta:", `Etiqueta_${data.code}`);
        if (nomeEscolhido === null || nomeEscolhido.trim() === "") return; 
        if (!nomeEscolhido.toLowerCase().endsWith('.pdf')) nomeEscolhido += '.pdf';
    }

    alert("Gerando a Etiqueta... Por favor, aguarde.");

    // ==========================================
    // 🛡️ MODO DEUS: DOWNLOAD BLINDADO (LINKS NOVOS - SEM ERRO 404)
    // ==========================================
    let ClassePDF = null;
    if (window['jspdf'] && window['jspdf']['jsPDF']) ClassePDF = window['jspdf']['jsPDF'];
    else if (window['jsPDF']) ClassePDF = window['jsPDF'];

    if (!ClassePDF) {
        console.warn("Forçando o download limpo do jsPDF pelos links oficiais...");
        const oldDefine = window.define;
        window.define = undefined; 

        try {
            await new Promise((resolve) => {
                const s = document.createElement('script');
                // Link oficial 1 (jsDelivr - NÃO É O CDNJS)
                s.src = "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js";
                s.onload = resolve;
                s.onerror = () => {
                    // Link oficial 2 (Unpkg - Plano B)
                    const s2 = document.createElement('script');
                    s2.src = "https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js";
                    s2.onload = resolve;
                    document.head.appendChild(s2);
                };
                document.head.appendChild(s);
            });
            
            if (window['jspdf'] && window['jspdf']['jsPDF']) ClassePDF = window['jspdf']['jsPDF'];
            else if (window['jsPDF']) ClassePDF = window['jsPDF'];
        } catch(e) { console.error(e); }

        window.define = oldDefine;
    }

    if (!ClassePDF) return alert("Erro Crítico: O navegador bloqueou o PDF.");

    const doc = new ClassePDF({ orientation: 'portrait', unit: 'mm', format: [100, 151] });

    // ==========================================
    // CARREGA IMAGENS (APENAS A LOGO DO CABEÇALHO)
    // ==========================================
    let logoData = null;
    try {
        const img = new Image(); img.src = 'logo.png'; img.crossOrigin = 'Anonymous';
        await new Promise((resolve) => {
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width; canvas.height = img.height;
                canvas.getContext('2d').drawImage(img, 0, 0);
                logoData = canvas.toDataURL('image/png'); resolve();
            };
            img.onerror = resolve; 
        });
    } catch(e) {}

    // ==========================================
    // DESENHA A ETIQUETA
    // ==========================================
    for (let i = 1; i <= qtdVolumes; i++) {
        if (i > 1) doc.addPage();
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, 100, 151, 'F');

        if (logoData) doc.addImage(logoData, 'PNG', 5, 5, 18, 18); 
        
        doc.setTextColor(11, 77, 162);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.text("MANÉ CARGO LOGÍSTICA", 95, 8.5, { align: "right" });
        
        doc.setTextColor(11, 77, 162);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.text("MAN\u00C9 CARGO LOG\u00CDSTICA", 95, 8.5, { align: "right" });
        doc.setTextColor(30, 58, 95);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.8);
        doc.text("CNPJ: 21.633.368/0001-67 | manecargo1@gmail.com", 95, 12.2, { align: "right" });
        doc.text("BR: Av. Mister Hull, 5764 - Fortaleza/CE (60356-001)", 95, 15.6, { align: "right" });
        doc.text("PT: R. 31 de Janeiro 1A, 2745-226 Queluz - Portugal", 95, 19.0, { align: "right" });
        doc.text("Tel: +351 928 496 385 | +55 19 2849-6385", 95, 22.4, { align: "right" });
        doc.setDrawColor(11, 77, 162);
        doc.setLineWidth(0.6);
        doc.line(5, 25, 95, 25);

        doc.setLineWidth(0.5);
        doc.setFillColor(255, 255, 255); 
        doc.roundedRect(5, 28, 90, 24, 2, 2, 'S'); 
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(11, 77, 162); doc.text("REMETENTE", 7, 32); doc.setTextColor(15, 23, 42);
        doc.line(7, 33, 48, 33); 
        
        doc.setFontSize(14);
        doc.text(data.client_name || 'CLIENTE', 7, 40);
        
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.text(`Tel: ${data.client_phone || '-'}`, 7, 46);
        doc.text(`Email: ${data.client_email ? data.client_email.substring(0, 35) : '-'}`, 7, 50);

        doc.setLineWidth(0.5);
        doc.roundedRect(5, 54, 43, 16, 2, 2, 'S');
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(11, 77, 162); doc.text("CÓDIGO DA ENCOMENDA", 26.5, 58, { align: "center" }); doc.setTextColor(15, 23, 42);
        doc.setFontSize(15);
        doc.text(data.code || '-', 26.5, 66, { align: "center" });

        doc.roundedRect(52, 54, 43, 16, 2, 2, 'S');
        doc.setFontSize(8);
        doc.setTextColor(11, 77, 162); doc.text("PESO TOTAL", 73.5, 58, { align: "center" }); doc.setTextColor(15, 23, 42);
        doc.setFontSize(15);
        doc.text(`${data.weight} kg`, 73.5, 66, { align: "center" });

        doc.roundedRect(5, 72, 90, 50, 2, 2, 'S');
        doc.setFontSize(8);
        doc.setTextColor(11, 77, 162); doc.text("CONTEÚDO / DESCRIÇÃO", 7, 76); doc.setTextColor(15, 23, 42);
        doc.line(7, 77, 40, 77);
        
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        let descText = data.description || 'Nenhum conteúdo informado.';
        let splitDesc = doc.splitTextToSize(descText, 86);
        doc.text(splitDesc, 7, 82);

        doc.line(5, 125, 95, 125); 
        
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(11, 77, 162); doc.text("NÚMERO DA BOX", 5, 131); doc.setTextColor(15, 23, 42);
        doc.setFontSize(22);
        doc.text(data.box_code || '---', 5, 142);

        doc.roundedRect(45, 128, 26, 17, 2, 2, 'S');
        doc.setFontSize(8);
        doc.setTextColor(11, 77, 162); doc.text("VOLUME", 58, 132, { align: "center" }); doc.setTextColor(15, 23, 42);
        doc.setFontSize(18);
        doc.text(`${i}/${qtdVolumes}`, 58, 141, { align: "center" });

        const limparTexto = (texto) => {
            if (!texto) return 'N/A';
            return texto.normalize("NFD").replace(/[^a-zA-Z0-9 \-]/g, "").trim();
        };

        const nomeSeguro = limparTexto(data.client_name).substring(0, 20);
        const boxSegura = limparTexto(data.box_code).substring(0, 15);
        const codigoSeguro = limparTexto(data.code).substring(0, 15);

        const textoDoQR = `BOX:${boxSegura}|ENC:${codigoSeguro}|VOL:${i}/${qtdVolumes}|${nomeSeguro}`;

        const qrTemp = document.createElement('div');
        new QRCode(qrTemp, {
            text: textoDoQR,
            width: 100, height: 100,
            correctLevel : QRCode.CorrectLevel.L
        });
        
        await new Promise(resolve => setTimeout(resolve, 50));
        const qrCanvas = qrTemp.querySelector('canvas');
        if (qrCanvas) {
            const qrData = qrCanvas.toDataURL('image/png');
            doc.addImage(qrData, 'PNG', 75, 126.5, 20, 20);
        }
        
        // CÓDIGO DO CARIMBO (LOGO GRANDE) FOI REMOVIDO DAQUI
    }

    // ==========================================
    // IMPRESSÃO E DOWNLOAD GARANTIDOS
    // ==========================================
    if (isMobile) {
        const blob = doc.output('blob');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = nomeEscolhido;
        document.body.appendChild(a);
        a.click(); 
        document.body.removeChild(a); 
        
        alert(`✅ O arquivo "${nomeEscolhido}" foi baixado!\n\nAbra o aplicativo Print Label e vá em 'Impressão de PDF' para imprimir.`);
    } else {
        doc.autoPrint(); 
        const blob = doc.output('blob');
        const url = URL.createObjectURL(blob);
        
        const iframe = document.createElement('iframe');
        iframe.style.visibility = 'hidden'; 
        iframe.style.position = 'absolute';
        iframe.style.width = '1px';
        iframe.style.height = '1px';
        iframe.src = url;
        document.body.appendChild(iframe);
        
        iframe.onload = function() {
            setTimeout(function() {
                try {
                    iframe.contentWindow.focus();
                    iframe.contentWindow.print();
                } catch (err) {
                    console.warn("Navegador bloqueou a impressão, abrindo em nova aba...");
                    window.open(url, '_blank'); 
                }
            }, 800); 
        };
    }
}
// ==========================================
// 🗑️ APAGAR ETIQUETAS SELECIONADAS EM MASSA
// ==========================================
async function apagarEtiquetasSelecionadas() {
    const marcados = document.querySelectorAll('.label-check:checked');
    
    if (marcados.length === 0) {
        return alert("⚠️ Selecione pelo menos uma etiqueta para apagar.");
    }

    if (!confirm(`Tem a certeza que deseja ocultar/apagar estas ${marcados.length} etiquetas? Elas deixarão de pesar no sistema.`)) {
        return;
    }

    // Pega os IDs de tudo o que foi selecionado
    const itensParaApagar = [];
    marcados.forEach(checkbox => {
        const objData = JSON.parse(checkbox.getAttribute('data-obj'));
        const tipoItem = checkbox.value.startsWith('box-') ? 'box' : 'order';
        itensParaApagar.push({ id: objData.id, type: tipoItem });
    });

    try {
        const res = await fetch('/api/labels/bulk-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: itensParaApagar })
        });
        
        const data = await res.json();
        
        if (data.success) {
            alert("✅ Etiquetas apagadas com sucesso! O sistema vai ficar mais rápido.");
            
            // Desmarca a caixinha principal "Selecionar Todos"
            const chkTodos = document.querySelector('input[onclick="toggleAllLabels(this)"]');
            if(chkTodos) chkTodos.checked = false;
            
            loadLabels(); // Recarrega a tela limpa
        } else {
            alert("Erro ao apagar: " + data.message);
        }
    } catch (e) {
        console.error(e);
        alert("Erro de conexão com o servidor ao tentar apagar.");
    }
}
// ============================================================
// LÓGICA DE RECIBOS PROFISSIONAIS (COM FILTRO DE LOTE 🚀)
// ============================================================
let receiptsLimit = 50;

function mcIsBoxDelivered(b) {
    const s1 = String((b && b.order_status) || '').toLowerCase().trim();
    const s2 = String((b && b.status) || '').toLowerCase().trim();
    return s1 === 'entregue' || s2 === 'entregue';
}

window.mcSetReceiptTab = function(tab) {
    window.mcReceiptTab = tab || 'active';
    window.verHistoricoCompleto = (window.mcReceiptTab === 'all');
    if (Array.isArray(window._mcRecCache)) {
        mcRenderReceipts(window._mcRecCache);
    } else {
        loadReceipts();
    }
};

window.mcSetReceiptLot = function(lot) {
    window._mcRecLot = lot || '';
    if (Array.isArray(window._mcRecCache)) {
        mcRenderReceipts(window._mcRecCache);
    } else {
        loadReceipts();
    }
};

function mcRenderReceipts(allBoxes) {
    const list = document.getElementById('receipts-list');
    const fullList = document.getElementById('full-receipts-list');
    if (!list) return;

    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const isClient = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client');
    const thClient = document.getElementById('rec-col-client');
    if (thClient) thClient.style.display = isClient ? 'none' : '';

    let scoped = Array.isArray(allBoxes) ? allBoxes.slice() : [];
    if (isClient) {
        scoped = scoped.filter(b => String(b.client_id) === String(currentUser.id));
    }

    const filterSelect = document.getElementById('receipts-lot-filter');
    const selectedLot = (typeof window._mcRecLot === 'string' && filterSelect)
        ? window._mcRecLot
        : (filterSelect ? filterSelect.value : '');

    if (filterSelect) {
        const lotesUnicos = [...new Set(scoped.map(b => b.lote || 'Sem Lote'))].sort();
        let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
        lotesUnicos.forEach(l => {
            htmlFiltro += '<option value="' + esc(l) + '">✈️ ' + esc(l) + '</option>';
        });
        filterSelect.innerHTML = htmlFiltro;
        if (lotesUnicos.includes(selectedLot) || selectedLot === '') {
            filterSelect.value = selectedLot;
        } else {
            window._mcRecLot = '';
            filterSelect.value = '';
        }
    }
    const activeLot = filterSelect ? filterSelect.value : '';

    const lotFiltered = activeLot !== ''
        ? scoped.filter(b => (b.lote || 'Sem Lote') === activeLot)
        : scoped;

    const activeCount = lotFiltered.filter(b => !mcIsBoxDelivered(b)).length;
    const deliveredCount = lotFiltered.filter(b => mcIsBoxDelivered(b)).length;
    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt('mc-rec-count-active', String(activeCount));
    setTxt('mc-rec-count-delivered', String(deliveredCount));
    setTxt('mc-rec-count-all', String(lotFiltered.length));

    const hasTabs = Boolean(document.getElementById('mc-rec-tabs'));
    if (typeof window.mcReceiptTab === 'undefined') {
        window.mcReceiptTab = window.verHistoricoCompleto ? 'all' : 'active';
    }
    const activeTab = (isClient && hasTabs) ? window.mcReceiptTab : 'all';
    if (hasTabs) {
        document.querySelectorAll('.mc-rec-tab').forEach(btn => {
            const on = btn.getAttribute('data-rec-tab') === activeTab;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
    }

    let boxes = lotFiltered.slice();
    if (isClient && hasTabs) {
        if (activeTab === 'active') boxes = boxes.filter(b => !mcIsBoxDelivered(b));
        else if (activeTab === 'delivered') boxes = boxes.filter(b => mcIsBoxDelivered(b));
    } else if (isClient && !window.verHistoricoCompleto) {
        boxes = boxes.filter(b => !mcIsBoxDelivered(b));
    }

    if (boxes.length === 0) {
        const goDelivBtn = (isClient && hasTabs && activeTab === 'active' && deliveredCount > 0)
            ? '<br><button type="button" onclick="mcSetReceiptTab(\'delivered\')">Ver ' + deliveredCount + ' recibo(s) de entregas concluídas</button>'
            : '';
        const emptyMsg = (activeTab === 'active' && deliveredCount > 0)
            ? 'Nenhum recibo em andamento agora.'
            : (activeTab === 'delivered' ? 'Nenhum recibo de entrega concluída ainda.' : 'Nenhum recibo encontrado para este filtro.');
        list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state"><strong>Nada por aqui</strong>' + esc(emptyMsg) + goDelivBtn + '</div></td></tr>';
        if (fullList) fullList.innerHTML = '<div class="mc-rec-state">' + esc(emptyMsg) + '</div>';
        return;
    }

    boxes.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
    const priceKg = Number(typeof globalPricePerKg !== 'undefined' ? globalPricePerKg : 0) || 0;

    const gruposPorEncomenda = new Map();
    boxes.forEach(box => {
        const loteDaCaixa = box.lote || 'Sem Lote';
        if (!box.order_id) return;
        const oid = Number(box.order_id);
        if (!gruposPorEncomenda.has(oid)) {
            gruposPorEncomenda.set(oid, {
                order_id: oid,
                order_code: box.order_code || ('#' + oid),
                client_name: box.client_name || 'Cliente',
                lote: loteDaCaixa,
                boxes: [],
                total_valor: 0
            });
        }
        const grp = gruposPorEncomenda.get(oid);
        grp.boxes.push(String(box.box_code || '-'));
        const peso = parseFloat(box.order_weight || 0) || 0;
        const freteEst = peso * priceKg;
        const vFrete = parseFloat(box.freight_amount) || parseFloat(box.amount) || freteEst;
        const vNf = parseFloat(box.nf_amount) || 0;
        grp.total_valor += (vFrete + vNf);
    });

    if (fullList) {
        const grupos = Array.from(gruposPorEncomenda.values());
        if (grupos.length === 0) {
            fullList.innerHTML = '<div class="mc-rec-state">Nenhum recibo completo para este filtro.</div>';
        } else {
            fullList.innerHTML = grupos.slice(0, 30).map(g => {
                const boxesTxt = g.boxes.map(c => '#' + esc(c)).join(', ');
                return '<div class="mc-rec-full-card">'
                    + '<div>'
                    + '<div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">'
                    + '<strong style="color:#0b4da2; font-size:13.5px;">' + esc(g.client_name) + '</strong>'
                    + '<span style="background:#e0f2fe; color:#0369a1; font-size:10.5px; font-weight:700; padding:2px 8px; border-radius:999px;">' + g.boxes.length + ' box(es)</span>'
                    + '</div>'
                    + '<div style="font-size:12px; color:#475569; margin-top:5px;"><strong>Encomenda:</strong> ' + esc(g.order_code) + ' • <strong>Lote:</strong> ' + esc(g.lote) + '</div>'
                    + '<div style="font-size:11.5px; color:#64748b; margin-top:3px;"><strong>Boxes:</strong> ' + boxesTxt + '</div>'
                    + '</div>'
                    + '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding-top:8px; border-top:1px dashed #cbd5e1;">'
                    + '<strong style="color:#059669; font-size:13.5px;">' + g.total_valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + '</strong>'
                    + '<button type="button" class="mc-rec-full-btn" onclick="printFullReceipt(' + Number(g.order_id) + ')"><i class="fas fa-file-invoice"></i> RECIBO COMPLETO</button>'
                    + '</div></div>';
            }).join('');
        }
    }

    let htmlBuffer = '';
    let renderizados = 0;
    const limit = Number(typeof receiptsLimit !== 'undefined' ? receiptsLimit : 50) || 50;

    for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (renderizados >= limit) break;

        const peso = parseFloat(box.order_weight || 0) || 0;
        const freteEstimado = peso * priceKg;
        const valorFrete = parseFloat(box.freight_amount) || parseFloat(box.amount) || freteEstimado;
        const valorNf = parseFloat(box.nf_amount) || 0;
        const valorReais = (valorFrete + valorNf).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const prodRaw = String(box.products || '---');
        const prodShort = prodRaw.length > 34 ? prodRaw.substring(0, 34) + '...' : prodRaw;
        const clientCol = isClient ? '' : '<td data-label="Cliente">' + esc(box.client_name || 'Desconhecido') + '</td>';
        const boxIdNum = Number(box.id) || 0;
        const orderIdNum = Number(box.order_id) || 0;
        const btnCompletoRow = orderIdNum > 0
            ? '<button type="button" class="mc-rec-btn-all" onclick="printFullReceipt(' + orderIdNum + ')" title="Recibo Completo da Encomenda"><i class="fas fa-layer-group"></i> COMPLETO</button>'
            : '';

        htmlBuffer += '<tr>'
            + '<td data-label="N° Box"><strong style="color:#0b4da2;">#' + esc(box.box_code || '-') + '</strong></td>'
            + clientCol
            + '<td data-label="Conteúdo"><small>' + esc(prodShort) + '</small></td>'
            + '<td data-label="Peso">' + peso.toFixed(2) + ' kg</td>'
            + '<td data-label="Valor" style="font-weight:700; color:#0b4da2;">' + esc(valorReais) + '</td>'
            + '<td data-label="Ação"><div class="mc-rec-actions"><button type="button" class="mc-rec-btn-ind" onclick="printReceipt(' + boxIdNum + ')"><i class="fas fa-print"></i> RECIBO</button>' + btnCompletoRow + '</div></td>'
            + '</tr>';
        renderizados++;
    }

    if (boxes.length > limit) {
        htmlBuffer += '<tr><td colspan="6" class="mc-rec-state-cell" style="text-align:center; padding:18px;">'
            + '<button type="button" onclick="loadMoreReceipts()" style="background:#0284c7; color:#fff; border:none; padding:10px 20px; border-radius:10px; cursor:pointer; font-weight:700; width:100%; max-width:300px;">'
            + '<i class="fas fa-chevron-down"></i> Mostrar recibos antigos...</button></td></tr>';
    }

    list.innerHTML = htmlBuffer;
}

async function loadReceipts() {
    const list = document.getElementById('receipts-list');
    const fullList = document.getElementById('full-receipts-list');
    if (!list) return;

    list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell" style="text-align:center; padding:20px;">Carregando recibos... <i class="fas fa-spinner fa-spin"></i></td></tr>';
    if (fullList) fullList.innerHTML = '<div class="mc-rec-state">Agrupando encomendas...</div>';

    try {
        const response = await fetch('/api/boxes');
        if (response.status === 401) {
            list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state error"><strong>Sessão expirada</strong>Faça login novamente para ver seus recibos.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div></td></tr>';
            if (fullList) fullList.innerHTML = '';
            return;
        }
        if (response.status === 429) {
            list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e clique em atualizar.<br><button type="button" onclick="loadReceipts()">Tentar novamente</button></div></td></tr>';
            if (fullList) fullList.innerHTML = '';
            return;
        }
        if (!response.ok) {
            list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state error"><strong>Não foi possível carregar os recibos</strong>Erro ' + Number(response.status) + ' no servidor.<br><button type="button" onclick="loadReceipts()">Tentar novamente</button></div></td></tr>';
            if (fullList) fullList.innerHTML = '';
            return;
        }
        const boxes = await response.json();
        if (!Array.isArray(boxes)) {
            list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state error"><strong>Resposta inesperada</strong>Tente novamente em instantes.<br><button type="button" onclick="loadReceipts()">Tentar novamente</button></div></td></tr>';
            if (fullList) fullList.innerHTML = '';
            return;
        }
        window._mcRecCache = boxes;
        mcRenderReceipts(boxes);
    } catch (err) {
        console.error('Erro ao carregar recibos:', err);
        list.innerHTML = '<tr><td colspan="6" class="mc-rec-state-cell"><div class="mc-rec-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadReceipts()">Tentar novamente</button></div></td></tr>';
        if (fullList) fullList.innerHTML = '';
    }
}

function loadMoreReceipts() {
    receiptsLimit += 50;
    loadReceipts();
}

function getManeCargoDestinationInfo(rawDest, rawCountry) {
    const probe = `${rawDest || ''} ${rawCountry || ''}`.trim();
    const isPortugal = /portugal|queluz|europa|lisboa|\bpt\b/i.test(probe);
    if (isPortugal) {
        return {
            isPortugal: true,
            destinoLabel: 'Portugal',
            cardTitle: 'RETIRADA EM PORTUGAL',
            local: 'R. 31 de Janeiro 1A, 2745-226 Queluz',
            bairro: 'Queluz - Portugal',
            contato: '+351 928 496 385'
        };
    }
    return {
        isPortugal: false,
        destinoLabel: 'Guiné-Bissau',
        cardTitle: 'RETIRADA EM GUINÉ-BISSAU',
        local: 'Rua Somec S/N (portão de Somec)',
        bairro: 'Bairro Militar - Bissau',
        contato: '+245 / +351 928 496 385'
    };
}

async function printFullReceipt(orderId) {
    let janelaRecibo = null;
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (!isMobile) {
        janelaRecibo = window.open('', '_blank');
        if (janelaRecibo) {
            janelaRecibo.document.write('<h2 style="font-family:sans-serif; text-align:center; margin-top:50px; color:#0b4da2;">Gerando Recibo Completo... Aguarde ⏳</h2>');
        }
    }

    try {
        const res = await fetch(`/api/full-receipt/${orderId}`);
        const data = await res.json();
        if (!data.success || !data.order) {
            if (janelaRecibo) janelaRecibo.close();
            return alert('Erro ao carregar Recibo Completo: ' + (data.msg || 'Encomenda não encontrada.'));
        }

        const ord = data.order;
        const boxes = Array.isArray(data.boxes) ? data.boxes : [];
        const dataHoje = new Date().toLocaleDateString('pt-BR');
        const destInfo = getManeCargoDestinationInfo(ord.destino || ord.destination, ord.country);

        const isPaid = Boolean(ord.is_paid || String(ord.invoice_status || '').toLowerCase() === 'approved');
        const stampStatus = isPaid ? 'PAGO' : 'PENDENTE';
        const stampColor = isPaid ? 'rgba(40, 167, 69, 0.25)' : 'rgba(220, 53, 69, 0.25)';
        const stampBorder = isPaid ? 'rgba(40, 167, 69, 0.4)' : 'rgba(216, 30, 49, 0.4)';

        const boxWithReceiver = boxes.find(b => b.receiver_name && String(b.receiver_name).trim() !== '');
        const receiverName = boxWithReceiver ? boxWithReceiver.receiver_name : 'O Próprio Cliente';
        const receiverDoc = boxWithReceiver && boxWithReceiver.receiver_doc ? boxWithReceiver.receiver_doc : '-';

        let somaTotal = 0;
        const linhasBoxes = boxes.length > 0 ? boxes.map(b => {
            const vBox = (parseFloat(b.freight_amount) || parseFloat(b.amount) || 0) + (parseFloat(b.nf_amount) || 0);
            somaTotal += vBox;
            return `
                <tr>
                    <td>
                        <span class="service-title">Box #${b.box_code || '-'} — Frete Internacional</span>
                        <span class="service-desc">Conteúdo: ${b.products || ord.description || 'Mercadoria Diversa'}</span>
                    </td>
                    <td>${b.lote || ord.lote || 'Sem Lote'}</td>
                    <td style="text-align:right; padding-right:20px;">${vBox.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td>
                </tr>
            `;
        }).join('') : `
            <tr>
                <td>
                    <span class="service-title">Box #01 — Frete Aéreo/Marítimo Internacional</span>
                    <span class="service-desc">Conteúdo: ${ord.description || 'Encomenda Internacional'}</span>
                </td>
                <td>${ord.lote || 'Sem Lote'}</td>
                <td style="text-align:right; padding-right:20px;">${(parseFloat(ord.price) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td>
            </tr>
        `;

        if (somaTotal <= 0) somaTotal = parseFloat(ord.price) || 0;
        const totalReais = somaTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

        const htmlCompleto = `<!DOCTYPE html>
<html lang="pt">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Recibo Completo Mané Cargo - ${ord.code || ord.id}</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;700;900&family=Roboto:wght@400;500;700&display=swap');
        :root { --azul-oficial: #0b4da2; --azul-escuro: #08346e; --dourado-luxo: #f5c518; --vermelho-total: #d32f2f; --fundo-cards: #f0f6ff; --texto-escuro: #1e3a5f; --borda-clara: #cfe0f5; }
        body { font-family: 'Roboto', sans-serif; color: var(--texto-escuro); margin: 0; padding: 15px; background: #fff; }
        .document-wrapper { border: 1px solid var(--borda-clara); padding: 25px; border-radius: 10px; position: relative; overflow: hidden; min-height: 950px; max-width: 820px; margin: 0 auto; }
        .watermark { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-35deg); font-size: 120px; font-family: 'Nunito', sans-serif; font-weight: 900; color: ${stampColor}; border: 8px solid ${stampBorder}; padding: 15px 55px; text-transform: uppercase; z-index: 9999; border-radius: 20px; pointer-events: none; letter-spacing: 10px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 18px; border-bottom: 3px solid var(--fundo-cards); margin-bottom: 18px; }
        .header-brand { display: flex; align-items: center; gap: 18px; }
        .header-brand img { width: 85px; height: 85px; object-fit: contain; }
        .brand-text h1 { margin: 0; font-family: 'Nunito', sans-serif; font-size: 27px; color: var(--azul-oficial); font-weight: 900; letter-spacing: 1.5px; }
        .brand-text p { margin: 3px 0 0 0; font-size: 11px; font-weight: 700; color: var(--dourado-luxo); letter-spacing: 0.5px; }
        .header-contact { text-align: right; font-size: 10.5px; line-height: 1.55; color: #695a5a; }
        .header-contact strong { color: var(--azul-oficial); }
        .title-bar { background: linear-gradient(135deg, #0b4da2 0%, #08346e 100%); color: #fff; border-radius: 8px; padding: 14px 20px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 22px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .title-bar h2 { margin: 0; font-family: 'Nunito', sans-serif; font-size: 19px; color: var(--dourado-luxo); font-weight: 900; }
        .title-info { display: flex; gap: 18px; }
        .info-badge { border-left: 2px solid rgba(255,255,255,0.2); padding-left: 14px; }
        .info-badge span { display: block; font-size: 9px; color: var(--dourado-luxo); text-transform: uppercase; font-weight: 700; margin-bottom: 3px; }
        .info-badge strong { font-size: 13.5px; }
        .cards-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 22px; }
        .info-card { background: var(--fundo-cards); border-radius: 8px; border-top: 4px solid var(--azul-oficial); padding: 14px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .info-card h3 { margin: 0 0 10px 0; font-size: 12.5px; color: var(--azul-oficial); text-transform: uppercase; font-weight: 800; }
        .data-row { display: flex; justify-content: space-between; gap: 6px; border-bottom: 1px dashed var(--borda-clara); padding: 5px 0; font-size: 11px; }
        .data-row:last-child { border-bottom: none; }
        .data-row span:first-child { font-weight: 700; color: #666; }
        .data-row span:last-child { font-weight: 600; color: var(--texto-escuro); text-align: right; }
        .alert-receiver { background: #fff3cd; border: 1px solid #ffeeba; color: #856404; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 11px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .alert-receiver strong { color: #d32f2f; display: block; margin-bottom: 3px; font-size: 11px; }
        .table-container { border-radius: 8px; overflow: hidden; border: 1px solid var(--borda-clara); margin-bottom: 25px; }
        table { width: 100%; border-collapse: collapse; }
        th { background: linear-gradient(135deg, #0b4da2 0%, #08346e 100%); color: var(--dourado-luxo); padding: 11px 12px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.8px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        th:not(:first-child) { text-align: center; }
        th:first-child { text-align: left; }
        td { padding: 11px 12px; font-size: 12px; border-bottom: 1px solid var(--borda-clara); }
        td:not(:first-child) { text-align: center; font-weight: 600; }
        tr:nth-child(even) { background-color: #fafbfc; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .service-title { font-weight: 700; color: var(--azul-oficial); display: block; margin-bottom: 3px; font-size: 12.5px; }
        .service-desc { font-size: 11px; color: #5c4242; }
        .checkout-area { text-align: right; margin-top: 18px; margin-bottom: 35px; width: 100%; }
        .totals-box { display: inline-block; width: 320px; }
        .total-pill { background-color: #d32f2f; color: #fff; padding: 12px 25px; border-radius: 30px; width: 100%; box-sizing: border-box; box-shadow: 0 5px 15px rgba(211, 47, 47, 0.3); display: table; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .total-pill span { display: table-cell; vertical-align: middle; }
        .total-pill-left { text-align: left; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
        .total-pill-right { text-align: right; font-size: 21px; font-weight: 900; }
        .footer-terms { text-align: center; font-size: 11px; color: #886e6e; margin-bottom: 45px; padding: 0 30px; font-style: italic; }
        .signatures { display: flex; justify-content: space-around; margin-top: 45px; padding-bottom: 15px; }
        .sign-box { width: 40%; text-align: center; }
        .sign-line { border-bottom: 1px solid var(--texto-escuro); margin-bottom: 8px; height: 28px; }
        .sign-box span { font-size: 12px; font-weight: 700; color: var(--texto-escuro); }
        @media print { body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } @page { size: A4 portrait; margin: 5mm; } }
    </style>
</head>
<body>
    <div class="document-wrapper">
        <div class="watermark">${stampStatus}</div>
        <div class="header">
            <div class="header-brand">
                <img src="${window.location.origin}/logo.png" alt="Logo">
                <div class="brand-text">
                    <h1>MANÉ CARGO</h1>
                    <p>AGÊNCIA DE LOGÍSTICA INTERNACIONAL</p>
                </div>
            </div>
            <div class="header-contact">
                <strong>CNPJ: 21.633.368/0001-67</strong><br>
                <strong>BR:</strong> Av. Mister Hull, 5764 - Antônio Bezerra, Fortaleza/CE (60356-001)<br>
                <strong>PT:</strong> R. 31 de Janeiro 1A, 2745-226 Queluz - Portugal<br>
                            <strong>GW:</strong> Rua Somec S/N (portão de Somec) - Bairro Militar, Bissau<br>
                <strong>GW:</strong> Rua Somec S/N (portão de Somec) - Bairro Militar, Bissau<br>
                <strong>Tel/WhatsApp:</strong> +351 928 496 385 | +55 19 2849-6385
            </div>
        </div>

        <div class="title-bar">
            <h2>RECIBO COMPLETO DE ENCOMENDA</h2>
            <div class="title-info">
                <div class="info-badge"><span>Boxes</span><strong>${boxes.length || 1}</strong></div>
                <div class="info-badge"><span>Ref</span><strong>${ord.code || '-'}</strong></div>
                <div class="info-badge"><span>Emissão</span><strong>${dataHoje}</strong></div>
            </div>
        </div>

        <div class="cards-grid">
            <div class="info-card">
                <h3>DADOS DO CLIENTE</h3>
                <div class="data-row"><span>Nome:</span> <span>${ord.client_name || 'Cliente'}</span></div>
                <div class="data-row"><span>Telefone:</span> <span>${ord.phone || '-'}</span></div>
                <div class="data-row"><span>Documento:</span> <span>${ord.document || '-'}</span></div>
                <div class="data-row"><span>País Cadastro:</span> <span>${ord.country || destInfo.destinoLabel}</span></div>
            </div>

            <div class="info-card">
                <h3>DADOS DO ENVIO</h3>
                <div class="data-row"><span>Destino:</span> <span>${destInfo.destinoLabel}</span></div>
                <div class="data-row"><span>Ref. Encomenda:</span> <span>${ord.code || '-'}</span></div>
                <div class="data-row"><span>Peso Total:</span> <span>${ord.weight || '0'} kg</span></div>
                <div class="data-row"><span>Volumes (Qtd):</span> <span>${ord.volumes || boxes.length || 1} volume(s)</span></div>
                <div class="data-row"><span>Status:</span> <span>${ord.status || 'Processando'}</span></div>
            </div>

            <div class="info-card">
                <h3>${destInfo.cardTitle}</h3>
                <div class="data-row"><span>Local:</span> <span>${destInfo.local}</span></div>
                <div class="data-row"><span>Bairro/Cidade:</span> <span>${destInfo.bairro}</span></div>
                <div class="data-row"><span>Contato:</span> <span>${destInfo.contato}</span></div>
                <div class="alert-receiver">
                    <strong>AUTORIZADO A RETIRAR:</strong>
                    👤 Nome: ${receiverName}<br>
                    📄 Bilhete: ${receiverDoc}
                </div>
            </div>
        </div>

        <div class="table-container">
            <table>
                <thead>
                    <tr>
                        <th>BOX / DESCRIÇÃO DOS SERVIÇOS</th>
                        <th style="width: 130px;">LOTE / ENVIO</th>
                        <th style="width: 150px; text-align:right; padding-right:20px;">VALOR</th>
                    </tr>
                </thead>
                <tbody>
                    ${linhasBoxes}
                </tbody>
            </table>
        </div>

        <div class="checkout-area">
            <div class="totals-box">
                <div class="total-pill">
                    <span class="total-pill-left">TOTAL GERAL:</span>
                    <span class="total-pill-right">${totalReais}</span>
                </div>
            </div>
        </div>

        <div class="footer-terms">
            Declaro que os itens acima listados foram conferidos na minha presença.<br>
            A Mané Cargo não se responsabiliza por itens não conferidos no local da retirada.
        </div>

        <div class="signatures">
            <div class="sign-box">
                <div class="sign-line"></div>
                <span>MANÉ CARGO LOGÍSTICA</span>
            </div>
            <div class="sign-box">
                <div class="sign-line"></div>
                <span>ASSINATURA DO CLIENTE</span>
            </div>
        </div>
    </div>
    <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 400); };</script>
</body>
</html>`;

        if (janelaRecibo) {
            janelaRecibo.document.open();
            janelaRecibo.document.write(htmlCompleto);
            janelaRecibo.document.close();
        } else {
            const win = window.open('', '_blank');
            if (win) {
                win.document.write(htmlCompleto);
                win.document.close();
            }
        }
    } catch (e) {
        if (janelaRecibo) janelaRecibo.close();
        alert('Erro ao gerar Recibo Completo.');
    }
}

async function printReceipt(boxId) {
    let janelaRecibo = null;
    
    // Detecta se é celular. Celular não lida bem com abas fantasmas, vamos usar link direto!
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    
    if (!isMobile) {
        // No PC, tenta abrir a aba antes para evitar bloqueio do navegador
        janelaRecibo = window.open('', '_blank');
        if (janelaRecibo) {
            janelaRecibo.document.write('<h2 style="font-family:sans-serif; text-align:center; margin-top:50px; color:#0b4da2;">Gerando seu recibo... Por favor, aguarde ⏳</h2>');
        }
    }

    try {
        const res = await fetch(`/api/receipt-data/${boxId}`); 
        const response = await res.json();
        
        if (!response.success) {
            if(janelaRecibo) janelaRecibo.close();
            return alert("Erro ao buscar dados do recibo: " + (response.msg || 'Erro desconhecido'));
        }

        const d = response.data;
        const comp = await getManeCargoCompanyCfg();
        const destInfo = getManeCargoDestinationInfo(d.destino || d.destination, d.country);

        // Cálculos Financeiros
        const nfVal = parseFloat(d.nf_amount) || 0;
        const freteVal = parseFloat(d.freight_amount) || parseFloat(d.amount) || 0; 
        const totalVal = freteVal + nfVal;

        const valorFreteReais = freteVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const valorNfReais = nfVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const valorTotalReais = totalVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        
        const dataHoje = new Date().toLocaleDateString('pt-BR');
        const stampStatus = d.is_paid ? 'PAGO' : 'PENDENTE';
        
        const stampColor = d.is_paid ? 'rgba(40, 167, 69, 0.25)' : 'rgba(220, 53, 69, 0.25)';
        const stampBorder = d.is_paid ? 'rgba(40, 167, 69, 0.4)' : 'rgba(216, 30, 49, 0.4)';

        // MONTANDO O HTML EXCLUSIVO DA IMPRESSÃO
        const receiptHTML = `
            <!DOCTYPE html>
            <html lang="pt">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Recibo Mané Cargo - ${d.box_code}</title>
                <style>
                    @import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;700;900&family=Roboto:wght@400;500;700&display=swap');
                    
                    :root { --azul-oficial: #0b4da2; --azul-escuro: #08346e; --dourado-luxo: #f5c518; --vermelho-total: #d32f2f; --fundo-cards: #f0f6ff; --texto-escuro: #1e3a5f; --borda-clara: #cfe0f5; }
                    body { font-family: 'Roboto', sans-serif; color: var(--texto-escuro); margin: 0; padding: 15px; background: #fff; }
                    .document-wrapper { border: 1px solid var(--borda-clara); padding: 25px; border-radius: 10px; position: relative; overflow: hidden; min-height: 950px; }
                    .watermark { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-35deg); font-size: 130px; font-family: 'Nunito', sans-serif; font-weight: 900; color: ${stampColor}; border: 8px solid ${stampBorder}; padding: 15px 60px; text-transform: uppercase; z-index: 9999; border-radius: 20px; pointer-events: none; letter-spacing: 10px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 20px; border-bottom: 3px solid var(--fundo-cards); margin-bottom: 20px; }
                    .header-brand { display: flex; align-items: center; gap: 20px; }
                    .header-brand img { width: 90px; height: 90px; object-fit: contain; }
                    .brand-text h1 { margin: 0; font-family: 'Nunito', sans-serif; font-size: 28px; color: var(--azul-oficial); font-weight: 900; letter-spacing: 1.5px;}
                    .brand-text p { margin: 3px 0 0 0; font-size: 11px; font-weight: 700; color: var(--dourado-luxo); letter-spacing: 0.5px;}
                    .header-contact { text-align: right; font-size: 11px; line-height: 1.6; color: #695a5a; }
                    .header-contact strong { color: var(--azul-oficial); font-size: 12px; }
                    .title-bar { background: linear-gradient(135deg, #0b4da2 0%, #08346e 100%); color: #fff; border-radius: 8px; padding: 15px 20px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 25px; box-shadow: 0 4px 10px rgba(10, 25, 49, 0.15); -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .title-bar h2 { margin: 0; font-family: 'Nunito', sans-serif; font-size: 20px; color: var(--dourado-luxo); font-weight: 900; }
                    .title-info { display: flex; gap: 20px; }
                    .info-badge { border-left: 2px solid rgba(121, 85, 85, 0.2); padding-left: 15px; }
                    .info-badge span { display: block; font-size: 9px; color: var(--dourado-luxo); text-transform: uppercase; font-weight: 700; margin-bottom: 4px; }
                    .info-badge strong { font-size: 14px; letter-spacing: 0.5px; }
                    .cards-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin-bottom: 25px; }
                    .info-card { background: var(--fundo-cards); border-radius: 8px; border-top: 4px solid var(--azul-oficial); padding: 15px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .info-card h3 { margin: 0 0 12px 0; font-size: 13px; color: var(--azul-oficial); text-transform: uppercase; font-weight: 800; }
                    .data-row { display: flex; justify-content: space-between; border-bottom: 1px dashed var(--borda-clara); padding: 6px 0; font-size: 11px; }
                    .data-row:last-child { border-bottom: none; }
                    .data-row span:first-child { font-weight: 700; color: #666; }
                    .data-row span:last-child { font-weight: 600; color: var(--texto-escuro); text-align: right; }
                    .alert-receiver { background: #fff3cd; border: 1px solid #ffeeba; color: #856404; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 11px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .alert-receiver strong { color: #d32f2f; display: block; margin-bottom: 4px; font-size: 11px; }
                    .table-container { border-radius: 8px; overflow: hidden; border: 1px solid var(--borda-clara); margin-bottom: 30px; }
                    table { width: 100%; border-collapse: collapse; }
                    th { background: linear-gradient(135deg, #0b4da2 0%, #08346e 100%); color: var(--dourado-luxo); padding: 12px; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    th:not(:first-child) { text-align: center; }
                    th:first-child { text-align: left; }
                    td { padding: 12px; font-size: 12px; border-bottom: 1px solid var(--borda-clara); }
                    td:not(:first-child) { text-align: center; font-weight: 600; }
                    tr:nth-child(even) { background-color: #fafbfc; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .service-title { font-weight: 700; color: var(--azul-oficial); display: block; margin-bottom: 4px; font-size: 13px;}
                    .service-desc { font-size: 11px; color: #5c4242; }
                    .checkout-area { text-align: right; margin-top: 20px; margin-bottom: 40px; width: 100%; }
                    .totals-box { display: inline-block; width: 320px; }
                    .total-pill { background-color: #d32f2f; color: #fff; padding: 12px 25px; border-radius: 30px; width: 100%; box-sizing: border-box; box-shadow: 0 5px 15px rgba(211, 47, 47, 0.3); display: table; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    .total-pill span { display: table-cell; vertical-align: middle; }
                    .total-pill-left { text-align: left; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
                    .total-pill-right { text-align: right; font-size: 22px; font-weight: 900; }
                    .footer-terms { text-align: center; font-size: 11px; color: #886e6e; margin-bottom: 50px; padding: 0 40px; font-style: italic; }
                    .signatures { display: flex; justify-content: space-around; margin-top: 50px; padding-bottom: 20px; }
                    .sign-box { width: 40%; text-align: center; }
                    .sign-line { border-bottom: 1px solid var(--texto-escuro); margin-bottom: 8px; height: 30px; }
                    .sign-box span { font-size: 12px; font-weight: 700; color: var(--texto-escuro); }
                    @media print { body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } @page { size: A4 portrait; margin: 5mm; } }
                </style>
            </head>
            <body>
                <div class="document-wrapper">
                    <div class="watermark">${stampStatus}</div>

                    <div class="header">
                        <div class="header-brand">
                            <img src="${window.location.origin}/logo.png" alt="Logo">
                            <div class="brand-text">
                                <h1>MANÉ CARGO</h1>
                                <p>AGENCIA DE LOGÍSTICA INTERNACIONAL</p>
                            </div>
                        </div>
                        <div class="header-contact">
                            <strong>CNPJ: 21.633.368/0001-67</strong><br>
                            <strong>BR:</strong> Av. Mister Hull, 5764 - Ant\u00F4nio Bezerra, Fortaleza/CE (60356-001)<br>
                            <strong>PT:</strong> R. 31 de Janeiro 1A, 2745-226 Queluz - Portugal<br>
                            <strong>Tel/WhatsApp:</strong> +351 928 496 385 | +55 19 2849-6385<br>
                            <strong>E-mail:</strong> manecargo1@gmail.com
                        </div>
                    </div>

                    <div class="title-bar">
                        <h2>RECIBO DE ENCOMENDA</h2>
                        <div class="title-info">
                            <div class="info-badge">
                                <span>Box Nº</span>
                                <strong>${d.box_code || '1'}</strong>
                            </div>
                            <div class="info-badge">
                                <span>Ref</span>
                                <strong>${d.order_code || '-'}</strong>
                            </div>
                            <div class="info-badge">
                                <span>Emissão</span>
                                <strong>${dataHoje}</strong>
                            </div>
                        </div>
                    </div>

                    <div class="cards-grid">
                        <div class="info-card">
                            <h3>DADOS DO CLIENTE</h3>
                            <div class="data-row"><span>Nome:</span> <span>${d.client_name || 'Cliente'}</span></div>
                            <div class="data-row"><span>Telefone:</span> <span>${d.phone || '-'}</span></div>
                            <div class="data-row"><span>Documento:</span> <span>${d.document || '-'}</span></div>
                            <div class="data-row"><span>Email:</span> <span>${d.email || '-'}</span></div>
                        </div>

                        <div class="info-card">
                            <h3>DADOS DO ENVIO</h3>
                            <div class="data-row"><span>Destino:</span> <span>${destInfo.destinoLabel}</span></div>
                            <div class="data-row"><span>Ref. Encomenda:</span> <span>${d.order_code || '-'}</span></div>
                            <div class="data-row"><span>Peso:</span> <span>${d.weight || '0'} kg</span></div>
                            <div class="data-row"><span>Volumes (Qtd):</span> <span>${d.volumes || '1'} volume(s)</span></div>
                            <div class="data-row"><span>Status:</span> <span>${d.order_status || 'Processando'}</span></div>
                        </div>

                        <div class="info-card">
                            <h3>${destInfo.cardTitle}</h3>
                            <div class="data-row"><span>Local:</span> <span>${destInfo.local}</span></div>
                            <div class="data-row"><span>Bairro/Cidade:</span> <span>${destInfo.bairro}</span></div>
                            <div class="data-row"><span>Contato:</span> <span>${destInfo.contato}</span></div>
                            <div class="alert-receiver">
                                <strong>AUTORIZADO A RETIRAR:</strong>
                                👤 Nome: ${d.receiver_name ? d.receiver_name : 'O Próprio Cliente'}<br>
                                📄 Bilhete: ${d.receiver_doc ? d.receiver_doc : '-'}
                            </div>
                        </div>
                    </div>

                    <div class="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>DESCRIÇÃO DOS SERVIÇOS</th>
                                    <th style="width: 120px;">PESO</th>
                                    <th style="width: 150px; text-align:right; padding-right:20px;">VALOR</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td>
                                        <span class="service-title">Frete Aéreo/Marítimo Internacional</span>
                                        <span class="service-desc">Conteúdo: ${d.products || 'Diversos'}</span>
                                    </td>
                                    <td>${d.weight || '0'} kg</td>
                                    <td style="text-align:right; padding-right:20px;">${valorFreteReais}</td>
                                </tr>
                                <tr>
                                    <td>
                                        <span class="service-title">Taxa de Despacho / Nota Fiscal</span>
                                        <span class="service-desc">Impostos e taxas aduaneiras</span>
                                    </td>
                                    <td>-</td>
                                    <td style="text-align:right; padding-right:20px;">${valorNfReais}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div class="checkout-area">
                        <div class="totals-box">
                            <div class="total-pill">
                                <span class="total-pill-left">TOTAL A PAGAR:</span>
                                <span class="total-pill-right">${valorTotalReais}</span>
                            </div>
                        </div>
                    </div>

                    <div class="footer-terms">
                        Declaro que os itens acima listados foram conferidos na minha presença.<br>
                        A Mané Cargo não se responsabiliza por itens não conferidos no local da retirada.
                    </div>

                    <div class="signatures">
                        <div class="sign-box">
                            <div class="sign-line"></div>
                            <span>MANÉ CARGO LOGÍSTICA</span>
                        </div>
                        <div class="sign-box">
                            <div class="sign-line"></div>
                            <span>ASSINATURA DO CLIENTE</span>
                        </div>
                    </div>
                </div>

                <script>
                    window.onload = function() {
                        setTimeout(() => { window.print(); }, 800);
                    };
                </script>
            </body>
            </html>
        `;

        if (janelaRecibo) {
            // Se abriu a aba no PC
            janelaRecibo.document.open();
            janelaRecibo.document.write(receiptHTML);
            janelaRecibo.document.close();
        } else {
            // 🚀 TRUQUE SUPREMO PARA O CELULAR (BLOB URL DIRETO)
            // Transforma o HTML numa página web real na hora e MUDA a tela atual do cliente!
            // O cliente vai ver o recibo em tela cheia, vai gerar o PDF, e depois é só ele apertar "Voltar" no celular.
            const blob = new Blob([receiptHTML], { type: 'text/html;charset=utf-8' });
            const blobUrl = URL.createObjectURL(blob);
            window.location.href = blobUrl;
        }

    } catch (e) {
        console.error(e);
        if (janelaRecibo) janelaRecibo.close();
        alert("Erro de conexão ao tentar gerar o recibo.");
    }
}
// ==========================================
// LÓGICA DO DASHBOARD (GRÁFICOS REAIS)
// ==========================================
let chartRevenue = null;
let chartStatus = null;

async function loadDashboardStats() {
    // Verifica se o elemento existe (evita erro se não for admin)
    if (!document.getElementById('revenueChart')) return;

    try {
        const res = await fetch('/api/dashboard-stats');
        const response = await res.json();
        
        if (!response.success) return;

        const d = response.data;

        // 1. Atualiza os Cards (KPIs)
        if(document.getElementById('kpi-revenue')) 
            document.getElementById('kpi-revenue').innerText = parseFloat(d.revenue).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        
        if(document.getElementById('kpi-weight')) 
            document.getElementById('kpi-weight').innerText = parseFloat(d.weight).toFixed(2) + ' kg';
        
        if(document.getElementById('kpi-orders')) 
            document.getElementById('kpi-orders').innerText = d.totalOrders;
        
        if(document.getElementById('kpi-clients')) 
            document.getElementById('kpi-clients').innerText = d.totalClients;

        // 2. Gráfico de Status (Rosca)
        const statusLabels = d.statusDistribution.map(i => i.status);
        const statusData = d.statusDistribution.map(i => i.count);
        // Cores fixas para status conhecidos, cinza para outros
        const statusColors = statusLabels.map(s => {
            if(s.includes('Pendente')) return '#ffc107'; // Amarelo
            if(s.includes('Entregue')) return '#28a745'; // Verde
            if(s.includes('Enviado') || s.includes('Trânsito')) return '#007bff'; // Azul
            if(s.includes('Recebido')) return '#17a2b8'; // Turquesa
            return '#6c757d'; // Cinza
        });

        const ctxStatus = document.getElementById('statusChart').getContext('2d');
        if (chartStatus) chartStatus.destroy();

        chartStatus = new Chart(ctxStatus, {
            type: 'doughnut',
            data: {
                labels: statusLabels,
                datasets: [{
                    data: statusData,
                    backgroundColor: statusColors,
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 10 } } }
            }
        });

        // 3. Gráfico Financeiro (Barras Reais)
        const ctxRevenue = document.getElementById('revenueChart').getContext('2d');
        if (chartRevenue) chartRevenue.destroy();

        // Extrai dados da API
        const months = d.revenueHistory.map(item => item.month); // Ex: ['01/2024', '02/2024']
        const values = d.revenueHistory.map(item => item.total);

        // Se não tiver dados, cria um mock vazio para não ficar feio
        const finalLabels = months.length ? months : ['Sem Dados'];
        const finalData = months.length ? values : [0];

        chartRevenue = new Chart(ctxRevenue, {
            type: 'bar',
            data: {
                labels: finalLabels,
                datasets: [{
                    label: 'Faturamento (R$)',
                    data: finalData,
                    backgroundColor: '#0b4da2',
                    borderRadius: 4,
                    barThickness: 40
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { 
                        beginAtZero: true,
                        ticks: { callback: (val) => 'R$ ' + val } // Formata eixo Y
                    }
                }
            }
        });

    } catch (err) {
        console.error("Erro ao carregar dashboard:", err);
    }
}
// ==========================================
// FUNÇÃO DE BACKUP MANUAL
// ==========================================
async function forceBackup() {
    if (!confirm("Deseja criar uma cópia de segurança do banco de dados agora?")) return;

    try {
        const btn = document.querySelector('button[onclick="forceBackup()"]');
        const originalText = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Salvando...';
        
        const res = await fetch('/api/admin/force-backup');
        const data = await res.json();

        if (data.success) {
            alert("✅ " + data.msg);
        } else {
            alert("❌ Erro: " + data.msg);
        }

        btn.innerHTML = originalText;

    } catch (err) {
        console.error(err);
        alert("Erro ao conectar com servidor.");
    }
}
// ==========================================
// LÓGICA DE DESPESAS
// ==========================================

async function loadExpenses() {
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const fmtBRL = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const tbody = document.getElementById('expenses-list');
    if (tbody) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px;">Carregando despesas... <i class="fas fa-spinner fa-spin"></i></td></tr>';
    }

    try {
        const res = await fetch('/api/expenses/list');
        if (res.status === 401) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (res.status === 403) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito ao administrador.</td></tr>';
            return;
        }
        if (res.status === 429) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos.</td></tr>';
            return;
        }
        if (!res.ok) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(res.status) + ' ao carregar despesas.</td></tr>';
        } else if (tbody) {
            const raw = await res.json();
            const list = Array.isArray(raw) ? raw : [];
            if (list.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#64748b;">Nenhuma despesa registrada.</td></tr>';
            } else {
                tbody.innerHTML = list.map(e => {
                    const eid = Number(e.id) || 0;
                    const dt = e.date ? new Date(e.date) : null;
                    const date = (dt && !isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-BR') : '-';
                    return '<tr>'
                        + '<td data-label="Data">' + esc(date) + '</td>'
                        + '<td data-label="Descrição">' + esc(e.description || '-') + '</td>'
                        + '<td data-label="Categoria"><span class="status-badge" style="background:#e2e8f0; color:#334155; padding:2px 8px; border-radius:999px; font-size:12px;">' + esc(e.category || '-') + '</span></td>'
                        + '<td data-label="Valor" style="color:#b91c1c; font-weight:bold;">- ' + esc(fmtBRL(e.amount)) + '</td>'
                        + '<td data-label="Ação"><button type="button" onclick="deleteExpense(' + eid + ')" title="Excluir despesa" style="color:#b91c1c; background:#fee2e2; border:none; border-radius:6px; padding:4px 9px; cursor:pointer; font-weight:bold;">X</button></td>'
                        + '</tr>';
                }).join('');
            }
        }
    } catch (err) {
        console.error('Erro ao carregar despesas:', err);
        if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro de conexão ao carregar despesas.</td></tr>';
    }

    try {
        const resFin = await fetch('/api/financial-report');
        if (!resFin.ok) return;
        const fin = await resFin.json();
        if (!fin || typeof fin !== 'object') return;
        const revEl = document.getElementById('fin-revenue');
        const expEl = document.getElementById('fin-expenses');
        const profitEl = document.getElementById('fin-profit');
        const profitVal = Number(fin.profit) || 0;
        if (revEl) revEl.innerText = fmtBRL(fin.revenue);
        if (expEl) expEl.innerText = fmtBRL(fin.expenses);
        if (profitEl) {
            profitEl.innerText = fmtBRL(profitVal);
            profitEl.style.color = profitVal >= 0 ? '#16a34a' : '#dc2626';
        }
    } catch (err) {
        console.error('Erro ao carregar relatório financeiro:', err);
    }
}

async function addExpense(e) {
    e.preventDefault();
    const descEl = document.getElementById('exp-desc');
    const catEl = document.getElementById('exp-cat');
    const amountEl = document.getElementById('exp-amount');
    const dateEl = document.getElementById('exp-date');
    const data = {
        description: descEl ? descEl.value.trim() : '',
        category: catEl ? catEl.value : '',
        amount: amountEl ? amountEl.value : '',
        date: dateEl ? dateEl.value : ''
    };
    const numAmount = Number(String(data.amount).replace(',', '.'));
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
        return alert('Informe um valor válido maior que zero.');
    }
    if (!confirm('Registrar saída de R$ ' + numAmount.toFixed(2).replace('.', ',') + '?')) return;

    try {
        const res = await fetch('/api/expenses/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.success === false) {
            return alert(json.msg || ('Erro ' + res.status + ' ao registrar despesa.'));
        }
        if (descEl) descEl.value = '';
        if (amountEl) amountEl.value = '';
        loadExpenses();
    } catch (err) {
        console.error('Erro ao registrar despesa:', err);
        alert('Erro de conexão ao registrar despesa.');
    }
}

async function deleteExpense(id) {
    if (!confirm('Apagar este registro?')) return;
    try {
        const res = await fetch('/api/expenses/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: Number(id) || 0 })
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.success === false) {
            return alert(json.msg || ('Erro ' + res.status + ' ao apagar despesa.'));
        }
        loadExpenses();
    } catch (err) {
        console.error('Erro ao apagar despesa:', err);
        alert('Erro de conexão ao apagar despesa.');
    }
}
// --- FUNÇÃO CORRIGIDA: Ler Logs de Auditoria ---
async function loadSystemLogs() {
    const list = document.getElementById('logs-list');
    if (!list) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px;">Carregando auditoria... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/admin/logs');
        if (res.status === 401) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (res.status === 403) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito ao administrador.</td></tr>';
            return;
        }
        if (res.status === 429) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos ao mesmo tempo. Tente novamente em instantes.</td></tr>';
            return;
        }
        if (!res.ok) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(res.status) + ' ao carregar auditoria.</td></tr>';
            return;
        }
        const logs = await res.json();
        if (!Array.isArray(logs) || logs.length === 0) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#64748b;">Nenhum registro encontrado.</td></tr>';
            return;
        }

        list.innerHTML = logs.map(log => {
            const dt = new Date(log.created_at);
            const date = isNaN(dt.getTime()) ? '-' : dt.toLocaleString('pt-BR');
            const userLabel = log.user_name || log.user_input || 'Sistema';
            const actionLabel = String(log.action || log.status || '-');
            const upper = actionLabel.toUpperCase();
            let color = '#334155';
            let bg = '#e2e8f0';
            if (/EXCLUS|FALH|ERRO|BLOQ/.test(upper)) { color = '#991b1b'; bg = '#fee2e2'; }
            else if (/CRIACA|SUCESS|APROV/.test(upper)) { color = '#166534'; bg = '#dcfce7'; }
            else if (/LOGIN/.test(upper)) { color = '#1d4ed8'; bg = '#dbeafe'; }
            const details = log.details || log.reason || log.device || '-';
            const ip = log.ip_address || '-';
            return '<tr style="border-bottom:1px solid #eee;">'
                + '<td style="padding:10px; font-size:12px; color:#64748b;">' + esc(date) + '</td>'
                + '<td style="padding:10px; font-weight:bold;">' + esc(userLabel) + '</td>'
                + '<td style="padding:10px;"><span style="background:' + bg + '; color:' + color + '; padding:3px 9px; border-radius:999px; font-size:11px; font-weight:bold;">' + esc(actionLabel) + '</span></td>'
                + '<td style="padding:10px; font-size:13px;">' + esc(details) + '</td>'
                + '<td style="padding:10px; font-family:monospace; font-size:12px;">' + esc(ip) + '</td>'
                + '</tr>';
        }).join('');
    } catch (error) {
        console.error(error);
        list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro ao carregar logs.</td></tr>';
    }
}
// ==========================================
// LÓGICA DE EMBARQUES (MANIFESTO)
// ==========================================

async function loadShipments() {
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const table = document.getElementById('shipments-list');
    const select = document.getElementById('target-shipment');
    const list = document.getElementById('pending-boxes-list');

    if (table) table.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px;">Carregando embarques... <i class="fas fa-spinner fa-spin"></i></td></tr>';
    if (list) list.innerHTML = '<li style="padding:10px; text-align:center; color:#64748b;">Carregando caixas pendentes...</li>';

    try {
        const res = await fetch('/api/shipments/list');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            const msg = res.status === 401 ? 'Sessão expirada. Faça login novamente.'
                : res.status === 403 ? 'Acesso restrito à equipe.'
                : res.status === 429 ? 'Muitos acessos simultâneos. Aguarde alguns segundos.'
                : 'Erro ' + Number(res.status) + ' ao carregar embarques.';
            if (table) table.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:#b91c1c;">' + msg + '</td></tr>';
            if (list) list.innerHTML = '';
            return;
        }
        const raw = await res.json();
        const shipments = Array.isArray(raw) ? raw : [];
        let rowsHtml = '';
        let optionsHtml = '<option value="">-- Selecione para Adicionar --</option>';
        shipments.forEach(s => {
            if (!s) return;
            const sid = Number(s.id) || 0;
            const dt = s.departure_date ? new Date(s.departure_date) : null;
            const dateStr = (dt && !isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-GB') : '-';
            const count = Number(s.box_count) || 0;
            rowsHtml += '<tr>'
                + '<td data-label="Código"><strong>' + esc(s.code || '-') + '</strong></td>'
                + '<td data-label="Tipo">' + esc(s.type || '-') + '</td>'
                + '<td data-label="Saída">' + esc(dateStr) + '</td>'
                + '<td data-label="Caixas">' + count + ' caixas</td>'
                + '<td data-label="Manifesto"><button type="button" onclick="printManifest(' + sid + ')" class="btn" style="padding:5px 10px; font-size:11px; background:#0b4da2; width:auto;"><i class="fas fa-file-alt"></i> MANIFESTO</button></td>'
                + '</tr>';
            if (s.status === 'Aberto') {
                optionsHtml += '<option value="' + sid + '">' + esc(s.code || '-') + ' (' + esc(s.type || '-') + ')</option>';
            }
        });
        if (table) {
            table.innerHTML = rowsHtml || '<tr><td colspan="5" style="text-align:center; padding:16px; color:#64748b;">Nenhum embarque cadastrado.</td></tr>';
        }
        if (select) select.innerHTML = optionsHtml;
    } catch (err) {
        console.error('Erro ao carregar embarques:', err);
        if (table) table.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:#b91c1c;">Erro de conexão ao carregar embarques.</td></tr>';
    }

    if (!list) return;
    try {
        const resBoxes = await fetch('/api/shipments/pending-boxes');
        if (!resBoxes.ok) {
            list.innerHTML = '<li style="padding:10px; text-align:center; color:#b91c1c;">Erro ' + Number(resBoxes.status) + ' ao carregar caixas pendentes.</li>';
            return;
        }
        const rawBoxes = await resBoxes.json();
        const boxes = Array.isArray(rawBoxes) ? rawBoxes : [];
        if (boxes.length === 0) {
            list.innerHTML = '<li style="padding:10px; text-align:center; color:#64748b;">Nenhuma caixa pendente.</li>';
            return;
        }
        list.innerHTML = boxes.map(b => {
            const bid = Number(b.id) || 0;
            return '<li style="background:#fff; padding:10px; border-bottom:1px solid #ddd; display:flex; justify-content:space-between; align-items:center; gap:8px;">'
                + '<div><strong>' + esc(b.box_code || '-') + '</strong><br><small>' + esc(b.client_name || '-') + '</small></div>'
                + '<button type="button" onclick="addToShipment(' + bid + ')" title="Adicionar ao lote" style="background:#28a745; color:#fff; border:none; border-radius:50%; width:28px; height:28px; cursor:pointer; font-weight:bold;">+</button>'
                + '</li>';
        }).join('');
    } catch (err) {
        console.error('Erro ao carregar caixas pendentes:', err);
        list.innerHTML = '<li style="padding:10px; text-align:center; color:#b91c1c;">Erro de conexão ao carregar caixas pendentes.</li>';
    }
}

// Criar Embarque
async function createShipment(e) {
    e.preventDefault();
    const codeEl = document.getElementById('ship-code');
    const typeEl = document.getElementById('ship-type');
    const dateEl = document.getElementById('ship-date');
    const data = {
        code: codeEl ? codeEl.value.trim() : '',
        type: typeEl ? typeEl.value : '',
        departure_date: dateEl ? dateEl.value : ''
    };
    if (!data.code) return alert('Informe o código do embarque.');

    try {
        const res = await fetch('/api/shipments/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.success === false) {
            return alert(json.msg || ('Erro ' + res.status + ' ao criar embarque.'));
        }
        if (codeEl) codeEl.value = '';
        loadShipments();
    } catch (err) {
        console.error('Erro ao criar embarque:', err);
        alert('Erro de conexão ao criar embarque.');
    }
}

// Adicionar Caixa ao Lote Selecionado
async function addToShipment(boxId) {
    const sel = document.getElementById('target-shipment');
    const shipId = sel ? sel.value : '';
    if (!shipId) return alert('Selecione um Lote de Destino no menu acima primeiro!');

    try {
        const res = await fetch('/api/shipments/add-box', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shipment_id: shipId, box_id: boxId })
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.success === false) {
            return alert(json.msg || ('Erro ' + res.status + ' ao adicionar caixa ao lote.'));
        }
        loadShipments();
    } catch (err) {
        console.error('Erro ao adicionar caixa:', err);
        alert('Erro de conexão ao adicionar caixa ao embarque.');
    }
}

// GERAR PDF DO MANIFESTO
async function printManifest(shipId) {
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const printArea = document.getElementById('print-area');
    if (!printArea) return alert('Área de impressão não encontrada nesta tela.');

    try {
        const res = await fetch('/api/shipments/manifest/' + encodeURIComponent(shipId));
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito à equipe.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        if (!res.ok) return alert('Erro ' + res.status + ' ao carregar manifesto.');

        const data = await res.json().catch(() => ({}));
        if (!data || !data.success || !data.shipment) {
            return alert(data.msg || 'Erro ao carregar dados do manifesto.');
        }

        const s = data.shipment;
        const items = Array.isArray(data.items) ? data.items : [];
        let totalWeight = 0;

        const rowsHtml = items.map((item, index) => {
            if (!item) return '';
            const w = parseFloat(item.weight) || 0;
            totalWeight += w;
            const contentPreview = String(item.products || '-').substring(0, 50);
            return '<tr style="border-bottom:1px solid #ccc;">'
                + '<td style="padding:8px; text-align:center;">' + (index + 1) + '</td>'
                + '<td style="padding:8px;">' + esc(item.box_code || '-') + '</td>'
                + '<td style="padding:8px;">' + esc(item.client_name || '-') + '<br><small>Doc: ' + esc(item.document || '-') + '</small></td>'
                + '<td style="padding:8px;">' + esc(item.country || '-') + '</td>'
                + '<td style="padding:8px; font-size:11px;">' + esc(contentPreview) + '</td>'
                + '<td style="padding:8px; text-align:center;">' + w.toFixed(2) + ' kg</td>'
                + '</tr>';
        }).join('');

        const dt = s.departure_date ? new Date(s.departure_date) : null;
        const dateStr = (dt && !isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-BR') : '-';

        printArea.innerHTML = '<div class="print-container">'
            + '<div style="text-align:center; margin-bottom:20px; border-bottom:2px solid #000; padding-bottom:10px;">'
            + '<h1 style="margin:0;">MANÉ CARGO LOGÍSTICA</h1>'
            + '<h2 style="margin:5px 0;">MANIFESTO DE CARGA INTERNACIONAL</h2>'
            + '<p style="margin:0;">LOTE: <strong>' + esc(s.code || '-') + '</strong> | TIPO: ' + esc(String(s.type || '-').toUpperCase()) + '</p>'
            + '<p style="margin:0; font-size:12px;">Saída: ' + esc(dateStr) + ' | Total Volumes: ' + items.length + '</p>'
            + '</div>'
            + '<table style="width:100%; border-collapse:collapse; font-size:12px;">'
            + '<thead><tr style="background:#eee; font-weight:bold;">'
            + '<th style="border:1px solid #000; padding:5px;">#</th>'
            + '<th style="border:1px solid #000; padding:5px;">BOX ID</th>'
            + '<th style="border:1px solid #000; padding:5px;">DESTINATÁRIO</th>'
            + '<th style="border:1px solid #000; padding:5px;">DESTINO</th>'
            + '<th style="border:1px solid #000; padding:5px;">CONTEÚDO</th>'
            + '<th style="border:1px solid #000; padding:5px;">PESO</th>'
            + '</tr></thead>'
            + '<tbody>' + (rowsHtml || '<tr><td colspan="6" style="padding:12px; text-align:center;">Nenhum volume neste embarque.</td></tr>') + '</tbody>'
            + '<tfoot><tr style="background:#000; color:#fff; font-weight:bold;">'
            + '<td colspan="5" style="text-align:right; padding:8px;">PESO TOTAL EMBARCADO:</td>'
            + '<td style="padding:8px; text-align:center;">' + totalWeight.toFixed(2) + ' kg</td>'
            + '</tr></tfoot></table>'
            + '<br><br><div style="text-align:center; font-size:10px;">'
            + '<p>Certifico que este manifesto representa fielmente a carga consolidada neste lote.</p>'
            + '<br>__________________________________________<br>Assinatura Responsável Mané Cargo</div>'
            + '</div>';

        setTimeout(() => { window.print(); }, 500);
    } catch (err) {
        console.error('Erro ao gerar manifesto:', err);
        alert('Erro de conexão ao gerar manifesto.');
    }
}
// --- FUNÇÃO: EXCLUIR ENCOMENDA ---
async function deleteOrder(id) {
    if (!confirm("⚠️ Tem certeza que deseja EXCLUIR esta encomenda? Essa ação não pode ser desfeita.")) {
        return;
    }

    try {
        const res = await fetch(`/api/orders/${id}`, { method: 'DELETE' });
        const data = await res.json();

        if (data.success) {
            alert("✅ Encomenda excluída!");
            loadOrders(); // Recarrega a tabela
        } else {
            alert("Erro ao excluir: " + data.message);
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão.");
    }
}

// ==========================================
// FUNÇÕES DE EDIÇÃO E EXCLUSÃO
// ==========================================

// 1. Prepara o Modal para NOVA encomenda (Limpa tudo)
function prepareNewOrder() {
    document.getElementById('new-order-form').reset();
    document.getElementById('editing-order-id').value = ''; 
    document.getElementById('modal-order-title').innerText = '📦 Nova Encomenda';
    
    loadClientsToSelect(); // Carrega a lista de clientes
    openModal('modal-order');
}

// 2. Prepara o Modal para EDITAR encomenda (Preenche dados)
async function editOrder(id) {
    try {
        await loadClientsToSelect(); // Garante que a lista de clientes esteja carregada

        const res = await fetch(`/api/orders/${id}`);
        const order = await res.json();

        if (!order) return alert('Encomenda não encontrada!');

        // Preenche o formulário com os dados do banco
        document.getElementById('editing-order-id').value = order.id;
        document.getElementById('order-code').value = order.code || '';
        document.getElementById('order-desc').value = order.description || '';
        document.getElementById('order-weight').value = order.weight || '';
        document.getElementById('order-status').value = order.status || 'Processando';
        document.getElementById('order-client-select').value = order.client_id || '';
        
        // 👇 AQUI ESTAVA FALTANDO O LOTE 👇
        document.getElementById('order-lote').value = order.lote || 'Sem Lote'; 

        // Muda título e abre
        document.getElementById('modal-order-title').innerText = '✏️ Editar Encomenda';
        openModal('modal-order');

    } catch (error) {
        console.error(error);
        alert('Erro ao carregar dados.');
    }
}
// [deleteOrder duplicada removida]

// 3. Salva a Encomenda (Detecta se é Nova ou Edição)
async function handleOrderSubmit(event) {
    event.preventDefault();

    const id = document.getElementById('editing-order-id').value;
    const lote = document.getElementById('order-lote').value;
    const client_id = document.getElementById('order-client-select').value;
    const code = document.getElementById('order-code').value;
    const description = document.getElementById('order-desc').value;
    const weight = document.getElementById('order-weight').value;
    const status = document.getElementById('order-status').value;

    const payload = {
        lote: lote,
        client_id: client_id,
        code: code,
        description: description,
        weight: weight,
        status: status
    };

    try {
        let res;
        
        if (id) {
            // Rota de Edição
            res = await fetch(`/api/orders/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        } else {
            // ✨ CORREÇÃO AQUI: Mudamos de '/api/orders' para '/api/orders/create'
            res = await fetch('/api/orders/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        }

        const data = await res.json();
        
        if (data.success) {
            alert("✅ Encomenda salva com sucesso!");
            closeModal('modal-order');
            if (typeof loadOrders === 'function') loadOrders(); 
        } else {
            alert("Erro ao salvar: " + (data.msg || "Verifique os dados."));
        }
    } catch (error) {
        console.error("Erro na requisição:", error);
        alert("Erro de conexão ao tentar salvar.");
    }
}

// --- FUNÇÃO AUXILIAR: ATUALIZAR ENCOMENDA (PUT) ---
async function updateOrder(id) {
    const data = {
        client_id: document.getElementById('order-client-select').value,
        code: document.getElementById('order-code').value,
        description: document.getElementById('order-desc').value,
        weight: document.getElementById('order-weight').value,
        status: document.getElementById('order-status').value,
        // ENVIANDO O LOTE PARA O BACKEND
        lote: document.getElementById('order-lote') ? document.getElementById('order-lote').value : 'Sem Lote'
    };

    try {
        const res = await fetch(`/api/orders/${id}`, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        
        const json = await res.json();
        if(json.success) {
            alert("✅ Atualizado com sucesso!");
            closeModal('modal-order');
            loadOrders();
        } else {
            alert("Erro: " + json.message);
        }
    } catch (e) {
        alert("Erro de conexão.");
    }
}

// --- FUNÇÃO AUXILIAR: CARREGAR CLIENTES NO SELECT DE EDIÇÃO ---
async function loadClientsToSelect() {
    const sel = document.getElementById('order-client-select');
    if(!sel) return;
    
    // Se já tiver opções carregadas (mais de 1), não recarrega para economizar dados
    if(sel.options.length > 1) return;

    try {
        const res = await fetch('/api/clients');
        const list = await res.json();
        
        sel.innerHTML = '<option value="">Selecione o Cliente...</option>';
        list.forEach(c => {
            sel.innerHTML += `<option value="${c.id}">${c.name}</option>`;
        });
    } catch (e) {
        console.error("Erro ao carregar lista de clientes para edição:", e);
    }
}


// --- FUNÇÃO: Carregar Lista de Funcionários ---
async function loadEmployees() {
    const list = document.getElementById('employees-list');
    if (!list) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px;">Carregando funcionários... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/admin/employees');
        if (res.status === 401) {
            list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (res.status === 403) {
            list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito ao administrador.</td></tr>';
            return;
        }
        if (res.status === 429) {
            list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos.</td></tr>';
            return;
        }
        if (!res.ok) {
            list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(res.status) + ' ao carregar funcionários.</td></tr>';
            return;
        }
        const data = await res.json();
        if (!data || !data.success || !Array.isArray(data.employees) || data.employees.length === 0) {
            list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#64748b;">Nenhum funcionário encontrado.</td></tr>';
            return;
        }

        list.innerHTML = data.employees.map(emp => {
            const empId = Number(emp.id) || 0;
            const isActive = Number(emp.active) === 1;
            const statusLabel = isActive
                ? '<span style="background:#dcfce7; color:#166534; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:bold;">Ativo</span>'
                : '<span style="background:#fee2e2; color:#991b1b; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:bold;">Bloqueado</span>';
            const btnColor = isActive ? '#dc3545' : '#28a745';
            const btnText = isActive ? 'Bloquear' : 'Ativar';
            const newStatus = isActive ? 0 : 1;
            return '<tr>'
                + '<td data-label="Nome" style="font-weight:600;">' + esc(emp.name || '-') + '</td>'
                + '<td data-label="Email">' + esc(emp.email || '-') + '</td>'
                + '<td data-label="Status">' + statusLabel + '</td>'
                + '<td data-label="Ações"><button type="button" onclick="toggleEmployee(' + empId + ', ' + newStatus + ')" class="btn" style="padding:6px 12px; font-size:12px; background-color:' + btnColor + '; color:#fff; width:auto; border-radius:6px;">' + btnText + '</button></td>'
                + '</tr>';
        }).join('');
    } catch (error) {
        console.error('Erro ao carregar funcionários:', error);
        list.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:18px; color:#b91c1c;">Erro de conexão ao carregar funcionários.</td></tr>';
    }
}

// --- FUNÇÃO: Botão de Ativar/Desativar Funcionário ---
async function toggleEmployee(id, newStatus) {
    const action = newStatus === 0 ? "BLOQUEAR" : "REATIVAR";
    if(!confirm(`Tem certeza que deseja ${action} o acesso deste funcionário?`)) {
        return;
    }

    try {
        const res = await fetch('/api/admin/toggle-employee', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, active: newStatus })
        });
        
        const data = await res.json();
        
        if (data.success) {
            loadEmployees(); // Recarrega a tabela para ver a mudança
        } else {
            alert("Erro ao alterar status.");
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão.");
    }
}
/* =========================================
   SISTEMA DE CÂMERA (ENTREGA & AVARIA)
   ========================================= */
const DeliveryProof = {
    stream: null,
    capturedImage: null,
    pendingOrderId: null,
    currentMode: 'delivery', // 'delivery' ou 'damage'

    // Abre a câmera (Aceita o ID e o MODO)
    start: function(orderId, mode = 'delivery') {
        this.pendingOrderId = orderId;
        this.currentMode = mode;
        
        const modal = document.getElementById('delivery-photo-modal');
        const video = document.getElementById('delivery-video');
        const preview = document.getElementById('delivery-preview');
        const btnSnap = document.getElementById('btn-snap-photo');
        const btnConfirm = document.getElementById('btn-confirm-delivery');
        const btnRetake = document.getElementById('btn-retake-photo'); // NOVO BOTÃO
        const title = document.querySelector('#delivery-photo-modal h3');
        const desc = document.querySelector('#delivery-photo-modal p');

        // 1. Muda os textos dependendo do modo
        if (this.currentMode === 'damage') {
            title.innerText = "⚠️ Relatar Avaria/Dano";
            desc.innerText = "Tire uma foto clara do dano na encomenda.";
            btnConfirm.innerText = "🚨 Confirmar Avaria";
            btnConfirm.classList.remove('btn-success');
            btnConfirm.classList.add('btn-danger'); // Botão vermelho
        } else {
            title.innerText = "📸 Comprovante de Entrega";
            desc.innerText = "Tire uma foto do pacote com o cliente.";
            btnConfirm.innerText = "✅ Confirmar Entrega";
            btnConfirm.classList.remove('btn-danger');
            btnConfirm.classList.add('btn-success'); // Botão verde
        }

        // Reseta visual para a câmera ao vivo
        if(preview) preview.style.display = 'none';
        if(video) video.style.display = 'block';
        if(btnSnap) btnSnap.classList.remove('hidden');
        if(btnConfirm) btnConfirm.classList.add('hidden');
        if(btnRetake) btnRetake.classList.add('hidden'); // Esconde o "Descartar"
        
        // Abre o modal
        if(modal) modal.classList.remove('hidden');

        // Tenta câmera traseira
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
            .then(stream => {
                this.stream = stream;
                if(video) {
                    video.srcObject = stream;
                    video.play();
                }
            })
            .catch(err => {
                console.error(err);
                alert("Erro ao abrir câmera. Verifique permissões ou HTTPS.");
                this.close();
            });
    },

    // Tira a foto
    snap: function() {
        const video = document.getElementById('delivery-video');
        const canvas = document.getElementById('delivery-canvas');
        const preview = document.getElementById('delivery-preview');
        
        if(!canvas || !video) return;

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        
        // Qualidade 0.7 (JPG)
        this.capturedImage = canvas.toDataURL('image/jpeg', 0.7); 
        
        if(preview) {
            preview.src = this.capturedImage;
            preview.style.display = 'block';
        }
        
        video.style.display = 'none';
        document.getElementById('btn-snap-photo').classList.add('hidden');
        
        // Mostra os botões de Confirmar e Descartar
        document.getElementById('btn-confirm-delivery').classList.remove('hidden');
        const btnRetake = document.getElementById('btn-retake-photo');
        if(btnRetake) btnRetake.classList.remove('hidden');
    },

    // 🔄 NOVA FUNÇÃO: DESCARTA A FOTO E VOLTA PARA A CÂMERA
    retake: function() {
        this.capturedImage = null;
        const video = document.getElementById('delivery-video');
        const preview = document.getElementById('delivery-preview');
        const btnSnap = document.getElementById('btn-snap-photo');
        const btnConfirm = document.getElementById('btn-confirm-delivery');
        const btnRetake = document.getElementById('btn-retake-photo');

        if(preview) preview.style.display = 'none'; // Esconde a foto
        if(video) video.style.display = 'block';    // Mostra a câmera

        if(btnSnap) btnSnap.classList.remove('hidden');  // Mostra botão de tirar foto
        if(btnConfirm) btnConfirm.classList.add('hidden'); // Esconde confirmar
        if(btnRetake) btnRetake.classList.add('hidden');   // Esconde descartar
    },

    // Confirma e envia
    confirm: function() {
        if (!this.capturedImage || !this.pendingOrderId) return;
        
        let newStatus = 'Entregue';
        let locationLog = 'App (Entrega)';

        if (this.currentMode === 'damage') {
            newStatus = 'Avaria'; // Cria status "Avaria"
            locationLog = 'Armazém (Registro de Dano)';
        }

        // Chama a função de update
        updateOrderWithProof(this.pendingOrderId, newStatus, locationLog, this.capturedImage);
        this.close();
    },

    close: function() {
        const modal = document.getElementById('delivery-photo-modal');
        if(modal) modal.classList.add('hidden');
        
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
            this.stream = null;
        }
    },

    view: function(imgData) {
        const imgFull = document.getElementById('proof-image-full');
        const modal = document.getElementById('view-proof-modal');
        if(imgFull && modal) {
            imgFull.src = imgData;
            modal.classList.remove('hidden');
        }
    }
};
// ==========================================
// DESCARTAR FOTO DE ENTREGA
// ==========================================
function discardDeliveryImage() {
    const fileInput = document.getElementById('camera-input');
    const previewContainer = document.getElementById('preview-container');
    const imagePreview = document.getElementById('image-preview');
    const btnSubmit = document.getElementById('btn-submit-delivery');

    // Limpa o arquivo selecionado e a imagem
    if (fileInput) fileInput.value = ''; 
    if (imagePreview) imagePreview.src = '';
    
    // Esconde a área de pré-visualização
    if (previewContainer) previewContainer.style.display = 'none';
    
    // Bloqueia o botão de "Confirmar Entrega" novamente por segurança
    if (btnSubmit) btnSubmit.disabled = true;
}
// --- FUNÇÃO DE UPDATE COM FOTO (Renomeada para ficar claro) ---
async function updateOrderWithProof(id, status, location, proofBase64) {
    const btn = document.getElementById('btn-confirm-delivery');
    if(btn) btn.innerText = "Enviando...";

    try {
        const res = await fetch('/api/orders/update', { 
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, status, location, delivery_proof: proofBase64 })
        });
        const data = await res.json();
        
        if(data.success) {
            alert("✅ Entrega confirmada com FOTO!");
            
            // 👉 A MÁGICA DA VELOCIDADE: Remove a encomenda dos dados locais se o status final for Entregue
            if (status === 'Entregue' && window.todasEncomendas) {
                const toggleBtn = document.getElementById('toggle-orders');
                // Só remove se o botão de "Mostrar Entregues" NÃO estiver marcado
                if (!toggleBtn || !toggleBtn.checked) {
                    window.todasEncomendas = window.todasEncomendas.filter(o => o.id !== id);
                }
            }
            
            loadOrders(); // Renderiza a tabela instantaneamente mais leve
        } else {
            alert("Erro: " + data.msg);
        }
    } catch(err) {
        console.error("Erro:", err);
        alert("Erro de conexão ao enviar foto.");
    } finally {
        if(btn) btn.innerText = "Confirmar";
    }
}
// Função auxiliar para decidir se abre Câmera ou atualiza direto
function checkDeliveryStatus(selectElement, id, name, code, phone) {
    const newStatus = selectElement.value;
    
    if (newStatus === 'Entregue') {
        // Se escolheu 'Entregue', ABRE A CÂMERA
        DeliveryProof.start(id);
    } else {
        // Se for qualquer outro status, atualiza normal (como era antes)
        updateOrderStatus(id, newStatus, name, code, phone);
    }
}
/* =========================================
   SISTEMA DE LEITOR DE QR CODE (SCANNER)
   ========================================= */
let html5QrcodeScanner = null;

function startScanner() {
    const modal = document.getElementById('scanner-modal');
    modal.classList.remove('hidden');

    // Configuração do Leitor
    html5QrcodeScanner = new Html5Qrcode("reader");
    
    const config = { fps: 10, qrbox: { width: 250, height: 250 } };
    
    // Inicia a câmera traseira (environment)
    html5QrcodeScanner.start({ facingMode: "environment" }, config, onScanSuccess, onScanFailure)
    .catch(err => {
        console.error("Erro ao iniciar câmera:", err);
        alert("Erro: Permita o acesso à câmera.");
        stopScanner();
    });
}

function onScanSuccess(decodedText, decodedResult) {
    // Toca um bipe (opcional, feedback sonoro)
    // const audio = new Audio('/beep.mp3'); audio.play();

    console.log(`Código lido: ${decodedText}`);
    
    // Para o scanner para não ficar lendo repetidamente
    stopScanner();

    // LÓGICA DE BUSCA:
    // O seu QR Code na etiqueta é gerado assim: "CODE:ENC-123|NomeCliente"
    // Vamos limpar para pegar só o código ou procurar o texto todo.
    
    let searchTerm = decodedText;
    
    // Se o QR Code tiver prefixo "CODE:", limpamos
    if (decodedText.includes("CODE:")) {
        const parts = decodedText.split('|'); // Separa o código do nome
        searchTerm = parts[0].replace("CODE:", "").trim();
    }

    handleScannedCode(searchTerm);
}

function onScanFailure(error) {
    // Não faça nada, apenas continua procurando
    // console.warn(`Code scan error = ${error}`);
}

function stopScanner() {
    if (html5QrcodeScanner) {
        html5QrcodeScanner.stop().then(() => {
            html5QrcodeScanner.clear();
            document.getElementById('scanner-modal').classList.add('hidden');
        }).catch(err => console.error(err));
    } else {
        document.getElementById('scanner-modal').classList.add('hidden');
    }
}

// O que fazer quando encontrar o código?
async function handleScannedCode(code) {
    // 1. Busca a encomenda no banco pelo código
    try {
        const res = await fetch('/api/orders');
        const orders = await res.json();
        
        // Procura a encomenda exata
        const found = orders.find(o => o.code === code || o.code.includes(code));

        if (found) {
            alert(`📦 Encomenda Encontrada: ${found.code}\nCliente: ${found.client_name}`);
            
            // AÇÃO AUTOMÁTICA: Abre o modal de edição dessa encomenda
            // Se você for funcionário, pode já querer mudar status
            editOrder(found.id); 
            
        } else {
            alert(`❌ Encomenda com código "${code}" não encontrada no sistema.`);
        }

    } catch (err) {
        alert("Erro ao buscar dados.");
    }
}
// ==========================================
// ✅ SELECIONAR TODAS AS ETIQUETAS (BOTAO CELULAR)
// ==========================================
let estadoSelecaoEtiquetas = false;

function alternarSelecaoTodas() {
    // Inverte o estado (Se estava marcado, desmarca. Se estava desmarcado, marca)
    estadoSelecaoEtiquetas = !estadoSelecaoEtiquetas;
    
    // Marca ou desmarca todas as caixinhas da tela
    document.querySelectorAll('.label-check').forEach(caixa => {
        caixa.checked = estadoSelecaoEtiquetas;
    });
    
    // Atualiza também a caixinha pequena lá do topo da tabela para ficar igual
    const chkTodos = document.querySelector('input[onclick="toggleAllLabels(this)"]');
    if(chkTodos) chkTodos.checked = estadoSelecaoEtiquetas;
}
function printLabel(code, name, weight, desc, qtd = 1) {
    const printWindow = window.open('', '', 'width=400,height=600');
    
    let labelsHTML = '';
    // 👇 O LOOP DA MÁGICA: Cria a etiqueta X vezes!
    for(let i = 0; i < qtd; i++) {
        // O page-break-after: always garante que cada etiqueta saia em um adesivo/página separada
        labelsHTML += `
            <div style="border:2px solid #000; padding:20px; margin:10px; page-break-after: always;">
                <h1>MANÉ CARGO</h1>
                <h2 style="font-size:40px; margin:10px 0;">${code}</h2>
                <div class="qrcode-container" data-text="${code}|${name}" style="display:flex; justify-content:center; margin:20px 0;"></div>
                <h3>${name}</h3>
                <p>${desc} - ${weight}kg</p>
                <p style="font-size:10px;">${new Date().toLocaleDateString()}</p>
            </div>
        `;
    }

    printWindow.document.write(`
        <html>
        <body style="text-align:center; font-family:Arial;">
            ${labelsHTML}
            <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
            <script>
                // Lê todas as divs de qrcode que criamos no loop e desenha a imagem nelas
                const qrcodes = document.querySelectorAll('.qrcode-container');
                qrcodes.forEach(container => {
                    new QRCode(container, {
                        text: container.getAttribute('data-text'),
                        width: 150,
                        height: 150
                    });
                });
                
                // Espera 1.5s para os QRCodes carregarem antes de abrir a janela de imprimir
                setTimeout(() => { window.print(); window.close(); }, 1500);
            </script>
        </body>
        </html>
    `);
}
function getTimelineHTML(status) {
    const steps = ['Agência', 'Em Transito Fort.', 'Em transito Lisboa', 'Chegou Bissau', 'Entregue'];
    const s = status ? status.toLowerCase() : '';
    
    let currentStepIndex = 0;
    if (s.includes('recebido') || s.includes('triagem') || s.includes('agencia') || s.includes('agência')) currentStepIndex = 0;
    if (s.includes('fortaleza') || s.includes('pinto martins') || s.includes('brasil')) currentStepIndex = 1;
    if (s.includes('lisboa') || s.includes('portugal') || s.includes('europa')) currentStepIndex = 2;
    if (s.includes('bissau') || s.includes('armazém') || s.includes('chegou')) currentStepIndex = 3;
    if (s.includes('entregue') || s.includes('retirado') || s.includes('concluído')) currentStepIndex = 4;

    const progressPercent = (currentStepIndex / (steps.length - 1)) * 100;

    let html = `
        <div class="timeline-container" style="position: relative; margin: 10px auto; padding: 10px 0; width: 100%; box-sizing: border-box;">
            
            <div style="position: absolute; top: 23px; left: 10%; width: 80%; height: 3px; background: #eee; z-index: 1;"></div>
            
            <div class="timeline-progress" style="position: absolute; top: 23px; left: 10%; width: ${(progressPercent * 0.8)}%; height: 3px; background: linear-gradient(90deg, #009ee3, #28a745); z-index: 2; transition: width 1s ease-in-out;"></div>
            
            <div style="display: flex; justify-content: space-between; position: relative; z-index: 3; width: 100%; box-sizing: border-box;">
    `;

    const icons = ['📦', '🛫', '🛬', '📍', '✅'];

    steps.forEach((step, index) => {
        const isCompleted = index <= currentStepIndex;
        const isActive = index === currentStepIndex;
        
        const bgColor = isActive ? '#009ee3' : (isCompleted ? '#28a745' : '#f0f0f0');
        const textColor = isActive ? '#0b4da2' : (isCompleted ? '#28a745' : '#888');
        const fontWeight = isActive ? 'bold' : 'normal';
        // Reduzimos o tamanho dos ícones e textos para caberem lado a lado no telemóvel
        const circleSize = '28px'; 
        const fontSizeIcon = '13px';
        const fontSizeText = '9px';

        html += `
            <div class="timeline-step" style="text-align: center; flex: 1; display: flex; flex-direction: column; align-items: center; min-width: 0; padding: 0 2px; box-sizing: border-box;">
                <div style="width: ${circleSize}; height: ${circleSize}; background: ${bgColor}; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-bottom: 5px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); font-size: ${fontSizeIcon}; transition: all 0.3s; ${isActive ? 'transform: scale(1.1); border: 2px solid #fff;' : ''}">
                    ${icons[index]}
                </div>
                <span style="font-size: ${fontSizeText}; font-weight: ${fontWeight}; color: ${textColor}; line-height: 1.1; text-align: center; width: 100%; word-wrap: break-word;">
                    ${step}
                </span>
            </div>
        `;
    });

    html += `</div></div>`;
    return html;
}
async function getZapQR(isAutoPoll) {
    const btn = document.querySelector('button[onclick="getZapQR()"]');
    const qrBox = document.getElementById('qr-container');
    const qrImg = document.getElementById('zap-qr-img');
    if (btn && !isAutoPoll) btn.innerText = "Gerando QR...";

    try {
        const response = await fetch('/api/admin/zap-qr');
        const data = await response.json();

        if (data.qr) {
            if (qrBox) qrBox.style.display = 'block';
            if (qrImg) qrImg.src = data.qr;
            if (btn) btn.innerText = "Aguardando Leitura...";
            clearTimeout(window._zapQrPollTimer);
            window._zapQrPollTimer = setTimeout(() => getZapQR(true), 4000);
        } else if (data.status === 'conectado') {
            clearTimeout(window._zapQrPollTimer);
            if (qrBox) qrBox.style.display = 'none';
            if (btn) btn.innerText = "WhatsApp Ativo ✅";
            if (!isAutoPoll) alert(data.msg || "WhatsApp conectado e ativo!");
        } else {
            if (btn) btn.innerText = "🔗 Conectar WhatsApp";
            if (!isAutoPoll) {
                alert(data.msg || data.message || "Iniciando motor do WhatsApp. Aguarde 3 segundos e clique novamente.");
            }
        }
    } catch (err) {
        if (btn) btn.innerText = "🔗 Conectar WhatsApp";
        if (!isAutoPoll) alert("Erro ao consultar QR Code do WhatsApp.");
    }
}
async function exportOrdersToExcel() {
    // Verifica permissão (Bloqueia apenas clientes, liberando Admin e Funcionários)
    if (currentUser.role === 'client') return alert('Acesso negado. Apenas administradores e funcionários.');

    const btn = document.querySelector('button[onclick="exportOrdersToExcel()"]');
    const oldText = btn.innerHTML;
    if(btn) btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Gerando...';

    try {
        // 1. Busca os dados mais recentes do servidor
        const res = await fetch('/api/orders');
        const orders = await res.json();

        if (orders.length === 0) {
            alert("Nenhuma encomenda para exportar.");
            if(btn) btn.innerHTML = oldText;
            return;
        }

        // 2. Formata os dados para ficarem bonitos no Excel (AGORA COM NOTA FISCAL SEPARADA!)
        const dataFormatted = orders.map(o => {
            // Puxa os valores certinhos que configuramos antes
            const basePrice = parseFloat(o.price) || 0;
            const freightValue = parseFloat(o.freight_amount) || basePrice;
            const nfValue = parseFloat(o.nf_amount) || 0;
            const finalPrice = freightValue + nfValue;

            return {
                "Código": o.code,
                "Cliente": o.client_name || o.name,
                "Telefone": o.client_phone || o.phone,
                "Descrição": o.description,
                "Peso (kg)": o.weight,
                "Frete (R$)": freightValue.toFixed(2),
                "Nota Fiscal (R$)": nfValue.toFixed(2),
                "Total (R$)": finalPrice.toFixed(2),
                "Status": o.status,
                "Data Criação": o.created_at ? new Date(o.created_at).toLocaleDateString('pt-BR') : '-',
                "Local Atual": o.delivery_location || '-'
            };
        });

        // 3. Cria a Planilha
        const worksheet = XLSX.utils.json_to_sheet(dataFormatted);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Encomendas");

        // 4. Ajusta largura das colunas para a nova estrutura
        const wscols = [
            {wch: 15}, // Código
            {wch: 25}, // Cliente
            {wch: 15}, // Telefone
            {wch: 30}, // Descrição
            {wch: 10}, // Peso
            {wch: 12}, // Frete
            {wch: 15}, // Nota Fiscal
            {wch: 12}, // Total
            {wch: 15}, // Status
            {wch: 15}, // Data
            {wch: 20}  // Local
        ];
        worksheet['!cols'] = wscols;

        // 5. Baixa o Arquivo
        const today = new Date().toISOString().slice(0,10);
        XLSX.writeFile(workbook, `Relatorio_Mané Cargo_${today}.xlsx`);

    } catch (error) {
        console.error("Erro ao exportar:", error);
        alert("Erro ao gerar Excel.");
    } finally {
        if(btn) btn.innerHTML = oldText;
    }
}
// ==========================================
// CENTRAL DE NOTIFICAÇÕES (CLIENTE) - CORRIGIDA
// ==========================================

// 1. Mostrar/Esconder o menu
function toggleNotifications() {
    const dropdown = document.getElementById('notif-dropdown');
    if (dropdown) {
        dropdown.classList.toggle('hidden');
    } else {
        console.error("❌ Erro: Elemento 'notif-dropdown' não encontrado no HTML.");
    }
}

// 2. Gerar Notificações baseadas nas Encomendas
function updateClientNotifications(orders) {
    console.log("🔔 Verificando notificações para", orders.length, "encomendas...");

    const list = document.getElementById('notif-list');
    const badge = document.getElementById('notif-badge');
    
    // Se não achar o sino no HTML, avisa no console (F12)
    if (!list || !badge) {
        console.warn("⚠️ AVISO: Os elementos do sino (notif-list ou notif-badge) não existem nesta página.");
        return;
    }

    let notifHTML = '';
    let count = 0;

    // Ordena: as mais novas primeiro
    const sortedOrders = [...orders].sort((a, b) => b.id - a.id);

    sortedOrders.forEach(o => {
        // Normaliza o status para evitar erros de maiúscula/minúscula
        // Ex: transforma "Entregue" em "entregue" para comparar
        const status = o.status ? o.status.toLowerCase().trim() : '';
        const code = o.code || '???';

        let icon = '📦';
        let style = 'notif-info';
        let text = `Status: <b>${o.status}</b>`;
        let show = false;

        // --- REGRAS DE NOTIFICAÇÃO ---
        
        // 1. Entregue
        if (status === 'entregue') {
            icon = '✅';
            style = 'notif-success';
            text = `Oba! A encomenda <b>${code}</b> foi entregue! 🎉`;
            show = true;
        } 
        // 2. Chegou / Disponível
        else if (status.includes('chegou') || status.includes('dispon') || status.includes('retirada')) {
            icon = '🏢';
            style = 'notif-success';
            text = `Sua caixa <b>${code}</b> já pode ser retirada!`;
            show = true;
            count++; // Importante: conta para a bolinha vermelha
        }
        // 3. Em Trânsito / Voo
        else if (status.includes('trânsito') || status.includes('transito') || status.includes('voo')) {
            icon = '✈️';
            style = 'notif-info';
            text = `A encomenda <b>${code}</b> está a caminho.`;
            show = true;
        }
        // 4. Pagamento Pendente
        else if (status.includes('pendente') && status.includes('pagamento')) {
            icon = '💲';
            style = 'notif-warn';
            text = `Pagamento pendente para a caixa <b>${code}</b>.`;
            show = true;
            count++; // Importante
        }
        // 5. Avaria (Novo)
        else if (status.includes('avaria') || status.includes('dano')) {
            icon = '⚠️';
            style = 'notif-warn'; // Ou criar uma classe notif-danger
            text = `Atenção: Houve um problema com a caixa <b>${code}</b>.`;
            show = true;
            count++;
        }

        // Se passar nas regras, adiciona ao HTML
        if (show) {
            notifHTML += `
                <div class="notif-item">
                    <div class="notif-icon ${style}">${icon}</div>
                    <div>${text}</div>
                </div>
            `;
        }
    });

    // Atualiza a lista na tela
    if (notifHTML !== '') {
        list.innerHTML = notifHTML;
    } else {
        list.innerHTML = '<div style="padding:15px; text-align:center; color:#999; font-size:12px;">Nenhuma notificação recente. 🍃</div>';
    }
    // --- PARTE ATUALIZADA DO CONTADOR ---
    console.log("🔴 Total de notificações não lidas:", count);
    
    if (count > 0) {
        badge.innerText = count;         // Coloca o número
        badge.classList.remove('hidden');// Mostra a bolinha
        
        // Adiciona um efeito de pulsar se tiver coisas importantes
        if(count > 0) {
            badge.classList.add('pulse-animation');
        }
    } else {
        badge.classList.add('hidden');   // Esconde se for zero
        badge.classList.remove('pulse-animation');
    }
}
// --- FUNÇÃO: CARREGAR LOGS DE ACESSO E AUDITORIA ---
async function loadAccessLogs() {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px;">Carregando histórico de acessos... <i class="fas fa-spinner fa-spin"></i></td></tr>';
    try {
        const response = await fetch('/api/admin/logs');
        if (response.status === 401) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (response.status === 403) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito ao administrador.</td></tr>';
            return;
        }
        if (response.status === 429) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos e tente novamente.</td></tr>';
            return;
        }
        if (!response.ok) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(response.status) + ' ao carregar histórico.</td></tr>';
            return;
        }
        const logs = await response.json();
        if (!Array.isArray(logs) || logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#64748b;">Nenhum acesso registrado.</td></tr>';
            return;
        }

        tbody.innerHTML = logs.map(log => {
            const st = String(log.status || '-');
            let statusColor = '#dc2626';
            if (st === 'Sucesso') statusColor = '#16a34a';
            else if (st === 'Exclusão') statusColor = '#dc2626';
            const dt = new Date(log.created_at);
            const date = isNaN(dt.getTime()) ? '-' : dt.toLocaleString('pt-BR');
            return '<tr>'
                + '<td style="padding:10px; border-bottom:1px solid #eee;">' + esc(date) + '</td>'
                + '<td style="padding:10px; border-bottom:1px solid #eee; font-weight:bold; color:#0b4da2;">' + esc(log.user_input || '-') + '</td>'
                + '<td style="padding:10px; border-bottom:1px solid #eee;"><span style="background:' + statusColor + '; color:#fff; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:bold;">' + esc(st) + '</span></td>'
                + '<td style="padding:10px; border-bottom:1px solid #eee;">' + esc(log.device || '-') + '</td>'
                + '<td style="padding:10px; border-bottom:1px solid #eee; font-family:monospace;">' + esc(log.ip_address || '-') + '</td>'
                + '<td style="padding:10px; border-bottom:1px solid #eee; color:#334155; font-weight:600;">' + esc(log.reason || '-') + '</td>'
                + '</tr>';
        }).join('');
    } catch (error) {
        console.error('Erro ao carregar logs:', error);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:18px; color:#b91c1c;">Erro de conexão ao carregar histórico.</td></tr>';
    }
}
// ==========================================
// ABA FINANCEIRO (TURBINADA 🚀 COM FILTRO DE LOTE)
// ==========================================
let financesLimit = 50;

async function loadFinances() {
    const tbody = document.getElementById('finances-list');
    if (!tbody) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px;">Carregando financeiro... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/finances/all');
        if (res.status === 401) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (res.status === 403) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito à equipe.</td></tr>';
            return;
        }
        if (res.status === 429) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos ao mesmo tempo. Aguarde alguns segundos.</td></tr>';
            return;
        }
        if (!res.ok) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(res.status) + ' ao carregar faturas.</td></tr>';
            return;
        }
        const rawFinances = await res.json();
        const finances = Array.isArray(rawFinances) ? rawFinances : [];
        const toggleBtn = document.getElementById('toggle-finances');
        const showCompleted = toggleBtn ? toggleBtn.checked : false;

        if (finances.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#64748b;">Nenhum registro encontrado.</td></tr>';
            return;
        }

        const filterSelect = document.getElementById('finances-lot-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : '';
        if (filterSelect) {
            const lotesUnicos = [...new Set(finances.map(f => String(f.lote || f.shipment_id || 'Sem Lote')))].sort();
            let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
            lotesUnicos.forEach(l => {
                htmlFiltro += '<option value="' + esc(l) + '">✈️ ' + esc(l) + '</option>';
            });
            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === '') {
                filterSelect.value = loteSelecionado;
            }
        }

        let htmlBuffer = '';
        let itensRenderizados = 0;
        let totalValidos = 0;
        const limit = Number(typeof financesLimit !== 'undefined' ? financesLimit : 50) || 50;

        for (let i = 0; i < finances.length; i++) {
            const item = finances[i];
            if (!item || item.type === 'Encomenda') continue;

            let statusPt = String(item.status || '');
            const statusLower = statusPt.toLowerCase();
            if (statusLower === 'pending') statusPt = 'Pendente';
            if (statusLower === 'paid' || statusLower === 'approved') statusPt = 'Pago';
            if (statusLower === 'cancelled' || statusLower === 'rejected') statusPt = 'Cancelado';

            if (statusPt === 'Pago' && !showCompleted) continue;
            const loteDesteItem = String(item.lote || item.shipment_id || 'Sem Lote');
            if (loteSelecionado !== '' && loteDesteItem !== String(loteSelecionado)) continue;

            totalValidos++;
            if (itensRenderizados >= limit) continue;

            let statusBadge = 'bg-warning';
            if (statusPt === 'Pago') statusBadge = 'bg-success';
            if (statusPt === 'Cancelado') statusBadge = 'bg-danger';
            const pesoText = item.weight ? (esc(item.weight) + ' kg') : '-';

            htmlBuffer += '<tr>'
                + '<td data-label="Código" style="font-weight:bold;">' + esc(item.id_code || 'N/A') + '</td>'
                + '<td data-label="Tipo"><span class="badge bg-primary">' + esc(item.type || '-') + '</span></td>'
                + '<td data-label="Cliente">' + esc(item.client_name || 'Desconhecido') + '</td>'
                + '<td data-label="Descrição">' + esc(item.description || '-') + '</td>'
                + '<td data-label="Peso" style="text-align:center;">' + pesoText + '</td>'
                + '<td data-label="Volumes" style="text-align:center; font-weight:bold; color:#d4af37;"><i class="fas fa-boxes"></i> ' + esc(item.volumes || '1') + '</td>'
                + '<td data-label="Status" style="text-align:center;"><span class="badge ' + statusBadge + '">' + esc(statusPt) + '</span></td>'
                + '</tr>';
            itensRenderizados++;
        }

        if (totalValidos > limit) {
            htmlBuffer += '<tr><td colspan="7" style="text-align:center; padding:20px;">'
                + '<button type="button" onclick="loadMoreFinances()" style="background:#00b1ea; color:white; border:none; padding:10px 20px; border-radius:8px; cursor:pointer; font-weight:bold; width:100%; max-width:300px;">'
                + '<i class="fas fa-chevron-down"></i> Mostrar registros antigos...</button></td></tr>';
        }
        if (itensRenderizados === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#64748b;">Nenhum registro encontrado para este envio.</td></tr>';
        } else {
            tbody.innerHTML = htmlBuffer;
        }
    } catch (e) {
        console.error('Erro ao carregar o financeiro', e);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:18px; color:#b91c1c;">Erro ao carregar dados.</td></tr>';
    }
}

function loadMoreFinances() {
    financesLimit += 50;
    loadFinances();
}

// Resetar o limite quando o botão de filtro do financeiro mudar (opcional)
document.getElementById('toggle-finances')?.addEventListener('change', () => {
    financesLimit = 50;
    loadFinances();
});
// Geração de PDF (Requer jspdf e autotable no HTML)
function exportFinancesPDF() {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    doc.setFontSize(18);
    doc.text("Relatório Financeiro - Mané Cargo", 14, 22);
    doc.setFontSize(11);
    doc.text("Gerado em: " + new Date().toLocaleString(), 14, 30);

    // Pega a tabela HTML pelo ID e converte para PDF automaticamente
    doc.autoTable({
        html: '#finances-table',
        startY: 35,
        theme: 'grid',
        styles: { fontSize: 9 },
        headStyles: { fillColor: [10, 25, 49] }, 
        
        didParseCell: function(data) {
            // ATUALIZADO: O Status agora é a coluna 6!
            // Índices: 0=Código, 1=Tipo, 2=Cliente, 3=Descrição, 4=Peso, 5=Volumes, 6=Status
            if (data.section === 'body' && data.column.index === 6) {
                
                const statusText = data.cell.text.join('').toLowerCase();

                if (statusText.includes('pago')) {
                    // Fundo Verde claro e Texto Verde Escuro
                    data.cell.styles.fillColor = [212, 237, 218]; 
                    data.cell.styles.textColor = [21, 87, 36];
                    data.cell.styles.fontStyle = 'bold';
                } 
                else if (statusText.includes('pendente') || statusText.includes('processando')) {
                    // Fundo Vermelho claro e Texto Vermelho Escuro
                    data.cell.styles.fillColor = [248, 215, 218];
                    data.cell.styles.textColor = [114, 28, 36];
                    data.cell.styles.fontStyle = 'bold';
                }
                else if (statusText.includes('cancelado')) {
                    // Fundo Cinza/Vermelho
                    data.cell.styles.fillColor = [255, 235, 238];
                    data.cell.styles.textColor = [211, 47, 47];
                    data.cell.styles.fontStyle = 'bold';
                }
            }
        }
    });

    doc.save('Relatorio_Financeiro.pdf');
}

// Geração de Excel Colorido (Requer ExcelJS e FileSaver)
async function exportFinancesExcel() {
    // 1. Cria a planilha
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Financeiro');

    // 2. Define as colunas e as larguras (NOVA COLUNA DE VOLUMES ADICIONADA)
    sheet.columns = [
        { header: 'Código', key: 'code', width: 15 },
        { header: 'Tipo', key: 'type', width: 15 },
        { header: 'Cliente', key: 'client', width: 25 },
        { header: 'Descrição', key: 'desc', width: 30 },
        { header: 'Peso', key: 'weight', width: 15 },
        { header: 'Volumes', key: 'volumes', width: 12 }, // <--- COLUNA NOVA!
        { header: 'Status', key: 'status', width: 20 }
    ];

    // 3. Pinta o cabeçalho de Azul Escuro
    sheet.getRow(1).eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1931' } };
        cell.font = { color: { argb: 'FFFFFFFF' }, bold: true };
    });

    // 4. Puxa as linhas da sua tabela HTML
    const rows = document.querySelectorAll('#finances-list tr');
    
    rows.forEach(tr => {
        if(tr.cells.length <= 1) return;

        // Pega os textos de cada coluna (ATUALIZADO PARA 7 COLUNAS)
        const rowData = {
            code: tr.cells[0].innerText,
            type: tr.cells[1].innerText,
            client: tr.cells[2].innerText,
            desc: tr.cells[3].innerText,
            weight: tr.cells[4].innerText,
            volumes: tr.cells[5].innerText, // <--- PEGA OS VOLUMES
            status: tr.cells[6].innerText   // <--- O STATUS PASSOU PARA O 6
        };

        const excelRow = sheet.addRow(rowData);

        // 5. Aplica as cores na coluna de Status (Agora é a Coluna 7 no Excel)
        const statusCell = excelRow.getCell(7);
        const statusText = rowData.status.toLowerCase();

        if (statusText.includes('pago')) {
            // Fundo Verde 
            statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4EDDA' } }; 
            statusCell.font = { color: { argb: 'FF155724' }, bold: true };
        } 
        else if (statusText.includes('pendente') || statusText.includes('processando')) {
            // Fundo Vermelho
            statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8D7DA' } }; 
            statusCell.font = { color: { argb: 'FF721C24' }, bold: true };
        }
        else if (statusText.includes('cancelado')) {
            // Fundo Cinza/Vermelho claro
            statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEBEE' } }; 
            statusCell.font = { color: { argb: 'FFD32F2F' }, bold: true };
        }
    });

    // 6. Gera o arquivo e faz o download
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    saveAs(blob, 'Relatorio_Financeiro.xlsx');
}
// ==============================================================
// GARANTIA DE TELA LIMPA AO CARREGAR A PÁGINA
// ==============================================================
document.addEventListener('DOMContentLoaded', () => {
    // Força a tela de login a não ter nenhuma classe de bandeira ao abrir
    const loginCard = document.querySelector('.login-card');
    if (loginCard) {
        loginCard.classList.remove(
            'bg-flag-GW', 'bg-flag-BR', 'bg-flag-PT', 'bg-flag-SN', 
            'bg-flag-US', 'bg-flag-FR', 'bg-flag-ES', 'bg-flag-MA', 
            'bg-flag-UK', 'bg-flag-CV'
        );
    }
});
// Função auxiliar necessária para converter a chave
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
        .replace(/\-/g, '+')
        .replace(/_/g, '/');

    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}


// Forçar o registro ao carregar a página
document.addEventListener('DOMContentLoaded', () => {
    if ('serviceWorker' in navigator) {
        // Pequeno atraso para garantir que tudo carregou
        setTimeout(() => {
            registerPush(); 
        }, 2000);
    }
});
// ============================================================
// LÓGICA DO BOTÃO FLUTUANTE (INSTALAÇÃO + ARRASTAR) - BLINDADO
// ============================================================
let deferredPrompt;
const installBtn = document.getElementById('btn-install-fab');
const iosModal = document.getElementById('modal-ios-install');

// 1. Mostrar o botão imediatamente se não estiver instalado
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
const isAndroid = /android/i.test(navigator.userAgent);
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

// FORÇA O BOTÃO A APARECER: Se não estiver instalado, mostra. 
// No Android, forçamos a exibição para driblar navegadores como Mi Browser (Xiaomi).
if (!isStandalone || (isAndroid && !isStandalone)) {
    if(installBtn) installBtn.style.display = 'flex';
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e; 
    if(installBtn) installBtn.style.display = 'flex'; // Garante que apareça
});

// ==========================================
// FÍSICA PARA ARRASTAR O BOTÃO PELA TELA
// ==========================================
let isDragging = false;
let moved = false; // Diferencia um "clique" de um "arrasto"
let startX, startY, initialX, initialY;

if (installBtn) {
    // Eventos de Toque (Celular)
    installBtn.addEventListener('touchstart', dragStart, { passive: false });
    document.addEventListener('touchmove', drag, { passive: false });
    document.addEventListener('touchend', dragEnd);

    // Eventos de Mouse (Computador)
    installBtn.addEventListener('mousedown', dragStart);
    document.addEventListener('mousemove', drag);
    document.addEventListener('mouseup', dragEnd);
}

function dragStart(e) {
    if (e.type === "touchstart") {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
    } else {
        startX = e.clientX;
        startY = e.clientY;
    }
    
    // Pega a posição exata do botão na tela antes de mover
    const rect = installBtn.getBoundingClientRect();
    initialX = rect.left;
    initialY = rect.top;
    
    // Fixa o botão pelas coordenadas top/left para facilitar o cálculo
    installBtn.style.left = initialX + 'px';
    installBtn.style.top = initialY + 'px';
    installBtn.style.bottom = 'auto';
    installBtn.style.right = 'auto';

    isDragging = true;
    moved = false; // Resetamos a variável que checa se o usuário só clicou
    installBtn.style.cursor = 'grabbing';
    installBtn.style.animation = 'none'; // Pausa o brilho enquanto arrasta
}

function drag(e) {
    if (!isDragging) return;
    e.preventDefault(); // Impede a tela de rolar junto

    let currentX = e.type === "touchmove" ? e.touches[0].clientX : e.clientX;
    let currentY = e.type === "touchmove" ? e.touches[0].clientY : e.clientY;

    let diffX = currentX - startX;
    let diffY = currentY - startY;

    // Se moveu mais de 5 pixels, nós consideramos um "arrasto" e não um "clique"
    if (Math.abs(diffX) > 5 || Math.abs(diffY) > 5) {
        moved = true;
    }

    let newX = initialX + diffX;
    let newY = initialY + diffY;

    // Limites da tela (para o botão não sumir pelas bordas)
    let maxX = window.innerWidth - installBtn.offsetWidth;
    let maxY = window.innerHeight - installBtn.offsetHeight;

    newX = Math.max(0, Math.min(newX, maxX));
    newY = Math.max(0, Math.min(newY, maxY));

    installBtn.style.left = newX + "px";
    installBtn.style.top = newY + "px";
}

function dragEnd(e) {
    if (!isDragging) return;
    isDragging = false;
    installBtn.style.cursor = 'grab';
    installBtn.style.animation = 'pulse-dourado 2s infinite'; // Volta a pulsar
}

// ==========================================
// AÇÃO DE CLIQUE (INSTALAR O APP)
// ==========================================
if (installBtn) {
    installBtn.addEventListener('click', async (e) => {
        // Se o cliente acabou de arrastar o botão, não faça a instalação!
        if (moved) return; 

        if (isIOS) {
            if(iosModal) iosModal.style.display = iosModal.style.display === 'block' ? 'none' : 'block';
        } else {
            if (deferredPrompt) {
                // Modo Moderno: O navegador permite abrir a janelinha
                deferredPrompt.prompt();
                const { outcome } = await deferredPrompt.userChoice;
                if (outcome === 'accepted') {
                    installBtn.style.display = 'none'; 
                }
                deferredPrompt = null;
            } else {
                // MODO RAIZ (XIAOMI E BLOQUEADOS): Se o navegador engoliu o evento, ensina na marra!
                alert("📲 Seu navegador bloqueou a instalação automática.\n\nPara instalar agora mesmo:\n\n1️⃣ Clique nos três pontinhos (⋮) ou no menu do seu navegador.\n2️⃣ Escolha 'Adicionar à tela inicial' ou 'Instalar aplicativo'.\n\nPronto! A Mané Cargo estará na sua tela inicial! 🚀");
            }
        }
    });
}

// Esconde o botão se o app for instalado com sucesso (independente de como foi instalado)
window.addEventListener('appinstalled', () => {
    if(installBtn) installBtn.style.display = 'none';
    deferredPrompt = null;
});

// ==========================================
// 🔔 SISTEMA DE NOTIFICAÇÕES WEB-PUSH (COM FAXINA AUTOMÁTICA)
// ==========================================
async function registerPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        console.warn("Push não suportado neste navegador.");
        return;
    }

    try {
        const register = await navigator.serviceWorker.register('/sw.js');
        
        // 🧹 CAÇADOR DE CHAVE VELHA: Se existir uma inscrição antiga, ele deleta sozinho!
        const existingSubscription = await register.pushManager.getSubscription();
        if (existingSubscription) {
            await existingSubscription.unsubscribe();
            console.log("🧹 Inscrição antiga removida automaticamente pelo sistema!");
        }

        const permission = await Notification.requestPermission();
        
        if (permission === 'granted') {
            const urlBase64ToUint8Array = (base64String) => {
                const padding = '='.repeat((4 - base64String.length % 4) % 4);
                const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
                const rawData = window.atob(base64);
                const outputArray = new Uint8Array(rawData.length);
                for (let i = 0; i < rawData.length; ++i) {
                    outputArray[i] = rawData.charCodeAt(i);
                }
                return outputArray;
            };

            // ⚠️ A CHAVE EXATA DO SEU .ENV
            const publicVapidKey = 'BHz6ezs_RX0nln77mT3xRFrBpf6WhAWwiedXWOwDoRl90r32Iwmgx4ROqxzLRWhwXHc_pvIejfWcKNOaPNFzEsY';
            const convertedKey = urlBase64ToUint8Array(publicVapidKey);

            // Cria a nova inscrição limpinha
            const subscription = await register.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: convertedKey
            });

            // Envia para o servidor salvar no banco
            await fetch('/api/notifications/subscribe', {
                method: 'POST',
                body: JSON.stringify(subscription),
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin' 
            });
            
            console.log("✅ Push ativado e chave nova salva com sucesso!");
        }
    } catch (e) {
        console.error("❌ Erro no processo de push:", e);
    }
}
// ==========================================
// FUNÇÃO EXCLUSIVA DO PAINEL DO ADMINISTRADOR (COM SELEÇÃO EM MASSA 🚀)
// ==========================================
async function loadInvoices() {
    const tbodyReview = document.getElementById('invoices-review-list');
    const tbodyPending = document.getElementById('invoices-pending-list');
    const tbodyPaid = document.getElementById('invoices-paid-list');
    
    if(!tbodyReview || !tbodyPending || !tbodyPaid) return;

    // Coloca mensagem de carregando adaptada ao novo número de colunas
    tbodyReview.innerHTML = '<tr><td colspan="7" style="text-align:center;">Carregando...</td></tr>';
    tbodyPending.innerHTML = '<tr><td colspan="7" style="text-align:center;">Carregando...</td></tr>';
    tbodyPaid.innerHTML = '<tr><td colspan="8" style="text-align:center;">Carregando...</td></tr>';

    try {
        const res = await fetch('/api/invoices/list');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            const msg = res.status === 401 ? 'Sessão expirada. Faça login novamente.'
                : res.status === 403 ? 'Acesso restrito à equipe.'
                : res.status === 429 ? 'Muitos acessos simultâneos. Aguarde alguns segundos.'
                : 'Erro ' + Number(res.status) + ' ao carregar faturas.';
            tbodyReview.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:16px; color:#b91c1c;">' + msg + '</td></tr>';
            tbodyPending.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:16px; color:#b91c1c;">' + msg + '</td></tr>';
            tbodyPaid.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:16px; color:#b91c1c;">' + msg + '</td></tr>';
            return;
        }
        const rawList = await res.json();
        const list = Array.isArray(rawList) ? rawList : [];

        // Limpa as tabelas para preencher
        const escInv = (v) => (typeof mcEscHtml === 'function')
            ? mcEscHtml(v)
            : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const safeUrlInv = (u) => {
            const s = String(u || '').trim();
            if (!s) return '';
            if (/^(javascript|data|vbscript):/i.test(s)) return '';
            if (/^https?:\/\//i.test(s)) return s;
            if (/^[a-zA-Z0-9+.-]+:/.test(s)) return '';
            return s;
        };

        tbodyReview.innerHTML = '';
        tbodyPending.innerHTML = '';
        tbodyPaid.innerHTML = '';

        const filterSelect = document.getElementById('invoice-lot-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : '';
        if (filterSelect) {
            const todosOsLotes = list.map(inv => String((inv && inv.lote) || 'Sem Lote'));
            const lotesUnicos = [...new Set(todosOsLotes)].sort();
            let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
            lotesUnicos.forEach(l => {
                htmlFiltro += '<option value="' + escInv(l) + '">✈️ ' + escInv(l) + '</option>';
            });
            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === '') {
                filterSelect.value = loteSelecionado;
            }
        }

        let countReview = 0, countPending = 0, countPaid = 0;
        const rowsPaid = [];
        const rowsReview = [];
        const rowsPending = [];
        const isAdmin = (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin');

        list.forEach(inv => {
            if (!inv) return;
            const loteDestaFatura = String(inv.lote || 'Sem Lote');
            if (loteSelecionado !== '' && loteDestaFatura !== String(loteSelecionado)) return;

            const invId = Number(inv.id) || 0;
            const receiptSafe = safeUrlInv(inv.receipt_url);
            let statusHtml = '';
            let deleteBtn = '';
            let actionButtons = '';

            if (isAdmin) {
                deleteBtn = '<button type="button" onclick="deleteInvoice(' + invId + ')" style="color:red; background:none; border:none; cursor:pointer; margin-left:10px;" title="Excluir"><i class="fas fa-trash"></i></button>';
                if (inv.status === 'pending') {
                    actionButtons = '<button type="button" onclick="forcePayInvoice(' + invId + ')" style="background:#f39c12; color:#fff; border:none; padding:5px 8px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold; width:auto;" title="Marcar como Pago Manualmente">💰 Mané Confirma pagamento Manual</button>';
                } else if (inv.status === 'in_review') {
                    actionButtons = '<button type="button" data-id="' + invId + '" data-url="' + escInv(receiptSafe) + '" onclick="viewReceipt(Number(this.dataset.id), this.dataset.url)" style="background:#17a2b8; color:#fff; border:none; padding:5px 8px; border-radius:4px; cursor:pointer; font-size:12px; margin-right:5px; width:auto;">👁️ Ver</button>'
                        + '<button type="button" onclick="approveInvoice(' + invId + ')" style="background:#28a745; color:#fff; border:none; padding:5px 8px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold; width:auto;">✅ Aprovar</button>';
                }
            } else {
                actionButtons = '-';
            }

            const refCode = inv.order_code || inv.raw_order || inv.box_code || 'Sem Ref.';
            const baseRowHTML = '<td data-label="Sel." style="text-align:center; padding:12px;"><input type="checkbox" class="invoice-check" value="' + invId + '"></td>'
                + '<td data-label="Ref." style="font-weight:bold; color:#0b4da2;">' + escInv(refCode) + '</td>'
                + '<td data-label="Cliente">' + escInv(inv.client_name || '-') + '</td>'
                + '<td data-label="Box">' + escInv(inv.box_code || '-') + '</td>'
                + '<td data-label="Valor" style="font-weight:bold;">R$ ' + escInv(inv.amount != null ? inv.amount : '0') + '</td>';

            if (inv.status === 'approved' || inv.status === 'paid') {
                statusHtml = '<span style="color:#16a34a; font-weight:bold;">✅ PAGO</span>';
                const dt = inv.created_at ? new Date(inv.created_at) : null;
                const dataFormatada = (dt && !isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-BR') : 'Sem data';
                rowsPaid.push('<tr style="border-bottom:1px solid #eee;">' + baseRowHTML
                    + '<td data-label="Data" style="color:#555; font-weight:bold;">' + escInv(dataFormatada) + '</td>'
                    + '<td data-label="Status">' + statusHtml + '</td>'
                    + '<td data-label="Ações"><div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">' + actionButtons + ' ' + deleteBtn + '</div></td>'
                    + '</tr>');
                countPaid++;
            } else if (inv.status === 'in_review') {
                statusHtml = '<span style="background-color:#2563eb; color:#fff; padding:2px 6px; border-radius:4px; font-weight:bold;">👀 Em Análise</span>';
                rowsReview.push('<tr style="border-bottom:1px solid #eee;">' + baseRowHTML
                    + '<td data-label="Status">' + statusHtml + '</td>'
                    + '<td data-label="Ações"><div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">' + actionButtons + ' ' + deleteBtn + '</div></td>'
                    + '</tr>');
                countReview++;
            } else {
                statusHtml = inv.status === 'pending'
                    ? '<span style="color:#d97706; font-weight:bold;">⏳ Pendente</span>'
                    : '<span style="color:#dc2626; font-weight:bold;">Cancelado</span>';
                rowsPending.push('<tr style="border-bottom:1px solid #eee;">' + baseRowHTML
                    + '<td data-label="Status">' + statusHtml + '</td>'
                    + '<td data-label="Ações"><div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">' + actionButtons + ' ' + deleteBtn + '</div></td>'
                    + '</tr>');
                countPending++;
            }
        });

        tbodyReview.innerHTML = countReview > 0
            ? rowsReview.join('')
            : '<tr><td colspan="7" style="text-align:center; padding:16px; color:#64748b;">Nenhuma fatura em análise.</td></tr>';
        tbodyPending.innerHTML = countPending > 0
            ? rowsPending.join('')
            : '<tr><td colspan="7" style="text-align:center; padding:16px; color:#64748b;">Nenhum cliente com pagamento pendente.</td></tr>';
        tbodyPaid.innerHTML = countPaid > 0
            ? rowsPaid.join('')
            : '<tr><td colspan="8" style="text-align:center; padding:16px; color:#64748b;">Nenhuma fatura paga ainda.</td></tr>';
    } catch (err) {
        console.error('Erro ao carregar faturas:', err);
        tbodyReview.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:16px; color:#b91c1c;">Erro ao carregar faturas. Tente atualizar a página.</td></tr>';
        tbodyPending.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:16px; color:#b91c1c;">Erro ao carregar faturas.</td></tr>';
        tbodyPaid.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:16px; color:#b91c1c;">Erro ao carregar faturas.</td></tr>';
    }
}

// ==========================================
// DAR BAIXA MANUAL (FORÇAR PAGAMENTO)
// ==========================================
async function forcePayInvoice(invoiceId) {
    if(!confirm("Tem certeza que deseja marcar esta fatura como PAGA manualmente? (O cliente não enviou comprovante pelo sistema)")) return;

    try {
        const res = await fetch(`/api/invoices/${invoiceId}/force-pay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        
        if(data.success) {
            alert("✅ Pagamento confirmado manualmente com sucesso!");
            loadInvoices(); // Atualiza a tabela
        } else {
            alert("Erro: " + data.message);
        }
    } catch (err) {
        alert("Erro de conexão ao forçar o pagamento.");
    }
}

// O Administrador clica para abrir a foto do comprovante e aprovar
function viewReceipt(invoiceId, receiptUrl) {
    const safeUrl = String(receiptUrl || '').trim();
    if (!safeUrl || !/^(\/uploads\/|https?:\/\/)/i.test(safeUrl)) {
        return alert("Erro: Link do comprovante inválido ou não encontrado.");
    }

    window.open(safeUrl, '_blank', 'noopener,noreferrer');

    setTimeout(async () => {
        const confirmar = confirm("Você abriu o comprovativo na outra aba.\n\nO dinheiro já caiu na sua conta?\nDeseja APROVAR este pagamento agora?");
        if (!confirmar) return;
        try {
            const res = await fetch('/api/invoices/' + encodeURIComponent(invoiceId) + '/approve-receipt', { method: 'POST' });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data || !data.success) {
                return alert('Erro ao aprovar: ' + ((data && (data.message || data.msg)) || ('Erro ' + res.status)));
            }
            alert("✅ Pagamento aprovado com sucesso!");
            if (typeof loadInvoices === 'function') loadInvoices();
        } catch (err) {
            alert("Erro de conexão.");
        }
    }, 1500);
}

// Abre a janela para o cliente ver o número da conta e anexar
function openEcobankModal(invoiceId) {
    document.getElementById('ecobank-invoice-id').value = invoiceId;
    document.getElementById('ecobank-receipt-file').value = ''; 
    document.getElementById('modal-ecobank').style.display = 'block';
}
// ==========================================
// FUNÇÃO PARA O CLIENTE/ADMIN VER A FOTO DA ENTREGA (LEVE)
// ==========================================
async function viewDeliveryPhoto(code) {
    try {
        const response = await fetch('/api/orders/' + encodeURIComponent(code) + '/photo');
        const data = await response.json().catch(() => null);

        if (!response.ok || !data || !data.proof_image) {
            alert("❌ Foto não encontrada para esta encomenda.");
            return;
        }

        const safeUrl = String(data.proof_image || '').trim();
        if (!/^(data:image\/(png|jpe?g|webp|gif);base64,|\/uploads\/|https?:\/\/)/i.test(safeUrl)) {
            alert("❌ Formato de imagem inválido.");
            return;
        }

        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.9); z-index:10000; display:flex; justify-content:center; align-items:center; flex-direction:column;';
        const img = document.createElement('img');
        img.src = safeUrl;
        img.alt = 'Comprovante de entrega';
        img.style.cssText = 'max-width:90%; max-height:80%; border-radius:10px; border:3px solid #009ee3; box-shadow:0 10px 25px rgba(0,0,0,0.5);';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = 'margin-top:20px; padding:12px 25px; background:#dc3545; color:white; border:none; border-radius:5px; font-size:16px; font-weight:bold; cursor:pointer;';
        btn.innerHTML = '<i class="fas fa-times"></i> Fechar Comprovante';
        btn.onclick = () => modal.remove();
        modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
        modal.appendChild(img);
        modal.appendChild(btn);
        document.body.appendChild(modal);
    } catch (err) {
        console.error("Erro ao carregar foto:", err);
        alert("❌ Erro de conexão ao buscar a foto do comprovante.");
    }
}

// ==========================================
// ABA DE ENTREGAS INTELIGENTE (OTIMIZADA)
// ==========================================
async function loadDeliveryList() {
    try {
        const esc = (v) => (typeof mcEscHtml === 'function')
            ? mcEscHtml(v)
            : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const list = document.getElementById('delivery-list');
        if (!list) return;

        let orders = Array.isArray(window.todasEncomendas) ? window.todasEncomendas : null;
        if (!orders) {
            list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px;">Carregando entregas... <i class="fas fa-spinner fa-spin"></i></td></tr>';
            const response = await fetch('/api/orders');
            if (response.status === 401) {
                list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
                return;
            }
            if (response.status === 403) {
                list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito à equipe.</td></tr>';
                return;
            }
            if (response.status === 429) {
                list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos.</td></tr>';
                return;
            }
            if (!response.ok) {
                list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(response.status) + ' ao carregar entregas.</td></tr>';
                return;
            }
            const rawOrders = await response.json();
            if (!Array.isArray(rawOrders)) {
                list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Resposta inválida ao carregar entregas.</td></tr>';
                return;
            }
            orders = rawOrders;
            window.todasEncomendas = orders;
        }

        const toggleBtn = document.getElementById('toggle-deliveries');
        const showCompleted = toggleBtn ? toggleBtn.checked : false;
        const filterSelect = document.getElementById('delivery-lot-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : '';

        if (filterSelect) {
            const todosOsLotes = orders.map(o => String((o && o.lote) || 'Sem Lote'));
            const lotesUnicos = [...new Set(todosOsLotes)].sort();
            let htmlFiltro = '<option value="">📦 Todos os Envios/Lotes</option>';
            lotesUnicos.forEach(l => {
                htmlFiltro += '<option value="' + esc(l) + '">✈️ ' + esc(l) + '</option>';
            });
            filterSelect.innerHTML = htmlFiltro;
            if (lotesUnicos.includes(loteSelecionado) || loteSelecionado === '') {
                filterSelect.value = loteSelecionado;
            }
        }

        let htmlTabela = '';

        orders.forEach(order => {
            if (!order) return;
            const isDelivered = order.status === 'Entregue';
            if (isDelivered && !showCompleted) return;
            const loteDestaOrder = String(order.lote || 'Sem Lote');
            if (loteSelecionado !== '' && loteDestaOrder !== loteSelecionado) return;

            const orderCode = String(order.code || '');
            const volumeExibicao = order.volumes_reais || order.volumes || '1';
            const actionHtml = isDelivered
                ? '<span style="color:#27ae60; font-weight:bold;"><i class="fas fa-check-circle"></i> JÁ ENTREGUE</span>'
                    + '<div style="display:flex; justify-content:center; gap:5px; margin-top:8px; flex-wrap:wrap;">'
                    + (order.has_proof_image
                        ? '<button type="button" data-code="' + esc(orderCode) + '" onclick="viewDeliveryPhoto(this.dataset.code)" style="color:#6f42c1; border:1px solid #6f42c1; background:none; padding:4px 10px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold;" title="Ver foto enviada"><i class="fas fa-camera"></i> Foto</button>'
                        : '')
                    + '<button type="button" data-code="' + esc(orderCode) + '" onclick="undoDelivery(this.dataset.code)" style="color:#dc3545; border:1px solid #dc3545; background:none; padding:4px 10px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold;" title="Apagar foto e tentar de novo"><i class="fas fa-undo"></i> Desfazer</button>'
                    + '</div>'
                : '<button type="button" data-code="' + esc(orderCode) + '" onclick="confirmDelivery(this.dataset.code)" class="btn" style="background:#27ae60; color:#fff; border:none; padding:8px 15px; border-radius:6px; cursor:pointer; width:auto;"><i class="fas fa-handshake"></i> CONFIRMAR ENTREGA</button>';

            htmlTabela += '<tr>'
                + '<td data-label="Código" style="font-weight:bold;">' + esc(orderCode || '-') + '</td>'
                + '<td data-label="Cliente">' + esc(order.client_name || '-') + '</td>'
                + '<td data-label="Volumes" style="text-align:center; font-weight:bold; color:#0b4da2;">' + esc(volumeExibicao) + '</td>'
                + '<td data-label="Status Atual"><span class="badge" style="background:' + (isDelivered ? '#27ae60' : '#f39c12') + '; color:#fff; padding:4px 8px; border-radius:6px;">' + esc(order.status || '-') + '</span></td>'
                + '<td data-label="Ação" style="text-align:center;">' + actionHtml + '</td>'
                + '</tr>';
        });

        list.innerHTML = htmlTabela || '<tr><td colspan="5" style="text-align:center; padding:18px; color:#64748b;">Nenhuma entrega encontrada para os filtros selecionados.</td></tr>';
    } catch (err) {
        console.error('Erro ao carregar lista de entregas:', err);
        const list = document.getElementById('delivery-list');
        if (list) list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#b91c1c;">Erro ao carregar entregas. Tente novamente.</td></tr>';
    }
}
// ==========================================
// CLIENTE ENVIA COMPROVANTE ECOBANK
// ==========================================
async function submitEcobankReceipt() {
    const invoiceId = document.getElementById('ecobank-invoice-id').value;
    const fileInput = document.getElementById('ecobank-receipt-file');
    
    if (fileInput.files.length === 0) return alert("Anexe a foto do comprovativo primeiro!");

    const formData = new FormData();
    formData.append('receipt', fileInput.files[0]);

    alert("A enviar o comprovativo... Aguarde.");
    try {
        const res = await fetch(`/api/invoices/${invoiceId}/upload-receipt`, { 
            method: 'POST', 
            body: formData 
        });
        const data = await res.json();
        
        if(data.success) {
            alert("✅ Comprovativo enviado! Aguarde a aprovação da Mané Cargo.");
            document.getElementById('modal-ecobank').style.display = 'none';
            if(typeof loadClientInvoices === 'function') loadClientInvoices();
        } else {
            alert("Erro: " + data.message);
        }
    } catch(err) { 
        console.error(err);
        alert("Erro ao enviar a imagem."); 
    }
}
async function approveInvoice(invoiceId) {
    if(!confirm("Tem certeza que deseja APROVAR e marcar esta fatura como PAGA?")) return;

    try {
        // CORREÇÃO AQUI: Usando a rota exata que nós criamos no seu server.js
        const res = await fetch(`/api/invoices/${invoiceId}/approve-receipt`, {
            method: 'POST'
        });
        
        const data = await res.json();
        if(data.success) {
            alert("✅ Pagamento aprovado com sucesso!");
            loadInvoices(); // Atualiza a tabela na hora
        } else {
            alert("Erro ao aprovar: " + data.message);
        }
    } catch (err) {
        console.error(err);
        alert("Erro de conexão ao tentar aprovar a fatura.");
    }
}
// ==========================================
// EXPORTAÇÃO DE BOXES (PDF E EXCEL DIRETOS)
// ==========================================

function exportBoxExcel() {
    // Cria a estrutura de um ficheiro Excel real (.xls) com cores e bordas
    let tableHTML = `
        <html xmlns:x="urn:schemas-microsoft-com:office:excel">
        <head><meta charset="utf-8"></head>
        <body>
            <table border="1" cellpadding="5">
                <thead>
                    <tr><th colspan="6" style="font-size: 18px; font-weight: bold; background-color: #f4f9ff; text-align: center; height: 40px;">📦 Relatório de Boxes - Mané Cargo</th></tr>
                    <tr style="background-color: #0b4da2; color: #ffffff; font-weight: bold;">
                        <th>N° Box</th><th>Cliente</th><th>Ref. Encomenda</th><th>Peso (Kg)</th><th>Valor Estimado</th><th>Produtos</th>
                    </tr>
                </thead>
                <tbody>
    `;

    // Pega os dados da tabela
    const trs = document.querySelectorAll("#box-table-body tr");
    trs.forEach(tr => {
        const tds = tr.querySelectorAll("td");
        if (tds.length > 0) {
            tableHTML += `<tr>
                <td>${tds[0].innerText}</td>
                <td>${tds[1].innerText}</td>
                <td>${tds[2].innerText}</td>
                <td>${tds[3].innerText.replace(' Kg', '')}</td>
                <td>${tds[4].innerText}</td>
                <td>${tds[5].innerText}</td>
            </tr>`;
        }
    });

    tableHTML += `</tbody></table></body></html>`;

    // Força o download como ficheiro .xls
    const blob = new Blob([tableHTML], { type: 'application/vnd.ms-excel' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "Mané Cargo_Relatorio_Boxes.xls";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

function exportBoxPDF() {
    // Muda o botão para mostrar que está a carregar (Opcional)
    const btn = event.currentTarget;
    const textoOriginal = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Baixando...';

    // Se a biblioteca de PDF ainda não existir, o sistema baixa ela automaticamente
    if (typeof html2pdf === 'undefined') {
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
        script.onload = () => gerarPDF(btn, textoOriginal);
        document.head.appendChild(script);
    } else {
        gerarPDF(btn, textoOriginal);
    }

    function gerarPDF(btn, textoOriginal) {
        // Pega os dados da tabela limpos
        let rowsHtml = '';
        const trs = document.querySelectorAll("#box-table-body tr");
        trs.forEach(tr => {
            const tds = tr.querySelectorAll("td");
            if (tds.length > 0) {
                rowsHtml += `
                <tr>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[0].innerText}</td>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[1].innerText}</td>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[2].innerText}</td>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[3].innerText}</td>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[4].innerText}</td>
                    <td style="border: 1px solid #ddd; padding: 8px;">${tds[5].innerText}</td>
                </tr>`;
            }
        });

        // Monta o visual do PDF
        const divTemp = document.createElement('div');
        divTemp.innerHTML = `
            <div style="font-family: Arial, sans-serif; padding: 20px; background: white;">
                <h2 style="color: #0b4da2; text-align: center; border-bottom: 2px solid #0b4da2; padding-bottom: 10px;">📦 Relatório de Boxes - Mané Cargo</h2>
                <table style="width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px;">
                    <thead>
                        <tr>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">N° Box</th>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">Cliente</th>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">Ref. Encomenda</th>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">Peso</th>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">Valor Estimado</th>
                            <th style="border: 1px solid #ddd; padding: 10px; background-color: #0b4da2; color: white;">Produtos</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>
        `;

        // Configurações do Ficheiro PDF
        const opt = {
            margin:       10,
            filename:     'Mané Cargo_Relatorio_Boxes.pdf',
            image:        { type: 'jpeg', quality: 0.98 },
            html2canvas:  { scale: 2, useCORS: true }, // useCORS garante que imagens carreguem no celular
            jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' }
        };

        // 🚀 LÓGICA À PROVA DE CELULAR: Extrai o arquivo bruto (Blob) e força o download
        html2pdf().set(opt).from(divTemp).toPdf().get('pdf').then(function(pdfObj) {
            const pdfBlob = pdfObj.output('blob');
            const blobUrl = URL.createObjectURL(pdfBlob);
            
            // Cria um link invisível e clica nele automaticamente
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = opt.filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);

            // Volta o botão ao normal
            btn.innerHTML = textoOriginal;
        }).catch(err => {
            console.error("Erro ao gerar PDF: ", err);
            btn.innerHTML = textoOriginal;
            alert("Erro ao gerar o relatório.");
        });
    }
}
// ==================================================================
// FUNÇÃO PARA FAZER LOGIN COM A BIOMETRIA (VERSÃO ÚNICA)
// ==================================================================
async function loginComBiometria() {
    const campoLogin = document.getElementById('login-user') || document.getElementById('email') || document.getElementById('login');
    const loginValue = campoLogin ? campoLogin.value.trim() : '';

    if (!loginValue) {
        alert("⚠️ Por favor, digite o seu Email ou Telefone primeiro, e depois clique no botão de Impressão Digital!");
        if (campoLogin) campoLogin.focus();
        return;
    }

    try {
        const resposta = await fetch('/api/webauthn/login-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // 🌟 OBRIGATÓRIO: Garante que a sessão vai junto!
            body: JSON.stringify({ login: loginValue })
        });

        const opcoes = await resposta.json();

        if (opcoes.error) {
            alert("⚠️ " + opcoes.error);
            return;
        }

        const credencial = await SimpleWebAuthnBrowser.startAuthentication(opcoes);

        const verificacao = await fetch('/api/webauthn/login-verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // 🌟 OBRIGATÓRIO: Garante que a sessão vai junto!
            body: JSON.stringify(credencial)
        });

        const resultado = await verificacao.json();

        if (resultado.success) {
            localStorage.setItem('userRole', resultado.role);
            if (resultado.role === 'client') window.location.href = 'dashboard-client.html';
            else if (resultado.role === 'employee') window.location.href = 'dashboard-employee.html';
            else window.location.href = 'dashboard-admin.html';
        } else {
            alert("❌ Impressão digital incorreta. " + (resultado.error || "Tente novamente."));
        }

    } catch (erro) {
        console.error("Erro no login:", erro);
        if (erro.name === 'NotAllowedError') {
            alert("⚠️ Login cancelado ou tempo esgotado.");
        } else {
            alert("❌ Erro ao reconhecer o seu dedo/rosto. Tente limpar o sensor.");
        }
    }
}

window.loginComBiometria = loginComBiometria;
// ==================================================================
// FUNÇÃO DA AYLA EXPLICANDO A BIOMETRIA (TEXTO E VOZ)
// ==================================================================
function explicarBiometriaAyla() {
    // 1. Cria o balão visual da Ayla
    let ciciMsg = document.getElementById('cici-bio-msg');
    if (!ciciMsg) {
        ciciMsg = document.createElement('div');
        ciciMsg.id = 'cici-bio-msg';
        ciciMsg.innerHTML = `
            <div style="display:flex; align-items:center; gap:15px; background:rgba(10, 25, 49, 0.95); padding:15px 20px; border-radius:15px; border:2px solid #009ee3; box-shadow:0 10px 30px rgba(0,158,227,0.4); color:#fff; max-width:350px;">
                <div style="font-size:35px; animation: bounce 2s infinite;">👩‍💻</div>
                <div>
                    <strong style="color:#009ee3; font-size:16px;">Assistente Ayla diz:</strong><br>
                    <span style="font-size:14px; line-height:1.4;">Oi! Sabia que você pode entrar na sua conta sem precisar digitar a senha? É só clicar no botão escuro "Ativar Impressão Digital Agora", e seguir as instruções na tela do seu celular! É super seguro!</span>
                </div>
            </div>
        `;
        ciciMsg.style.position = 'fixed';
        ciciMsg.style.bottom = '30px';
        ciciMsg.style.right = '20px';
        ciciMsg.style.zIndex = '9999';
        ciciMsg.style.transform = 'translateY(150px)';
        ciciMsg.style.opacity = '0';
        ciciMsg.style.transition = 'all 0.6s cubic-bezier(0.68, -0.55, 0.265, 1.55)';
        document.body.appendChild(ciciMsg);
    }

    // Faz a Ayla subir na tela
    setTimeout(() => {
        ciciMsg.style.transform = 'translateY(0)';
        ciciMsg.style.opacity = '1';
    }, 100);

    // 2. A MÁGICA DA VOZ DA AYLA 🎙️
    const textoFalado = "Oi! Sabia que você pode entrar na sua conta sem precisar digitar a senha? É só clicar no botão escuro: Ativar Impressão Digital Agora, e seguir as instruções na tela do seu celular! É super seguro!";
    const vozAyla = new SpeechSynthesisUtterance(textoFalado);
    vozAyla.lang = 'pt-BR'; // Sotaque em português do Brasil
    vozAyla.rate = 1.05; // Velocidade um pouquinho mais rápida e dinâmica
    vozAyla.pitch = 1.2; // Voz mais feminina e simpática
    
    // Cancela falas anteriores e começa a falar
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(vozAyla);

    // 3. Faz o botão de Ativar a Biometria piscar e brilhar
    const btnBio = document.getElementById('btn-ativar-bio');
    if (btnBio) {
        btnBio.style.transition = 'all 0.3s';
        btnBio.style.background = '#009ee3';
        btnBio.style.color = '#fff';
        btnBio.style.boxShadow = '0 0 20px #009ee3';
        btnBio.style.transform = 'scale(1.05)';
        
        // Tira o brilho depois de 10 segundos
        setTimeout(() => {
            btnBio.style.background = '#0b4da2';
            btnBio.style.color = '#d4af37';
            btnBio.style.boxShadow = 'none';
            btnBio.style.transform = 'scale(1)';
        }, 10000);
    }
    
    // 4. A Ayla vai embora da tela depois de 12 segundos (tempo suficiente para ela terminar de falar)
    setTimeout(() => {
        if (ciciMsg) {
            ciciMsg.style.transform = 'translateY(150px)';
            ciciMsg.style.opacity = '0';
            setTimeout(() => ciciMsg.remove(), 600);
        }
    }, 12000);
}
// ==================================================================
// FUNÇÃO UNIVERSAL DA AYLA (FALA ERROS E SUCESSOS)
// ==================================================================
function ciciAvisa(mensagemTexto, tipo = 'info') {
    // Define as cores e o rostinho dependendo se é erro ou sucesso
    let cor = '#009ee3'; // Azul por padrão
    let emoji = '👩‍💻';
    
    if (tipo === 'erro') {
        cor = '#ff4d4d'; // Vermelho para erros
        emoji = '😟';
    } else if (tipo === 'sucesso') {
        cor = '#4CAF50'; // Verde para sucesso
        emoji = '🎉';
    }

    // Se já tiver uma mensagem da Ayla na tela, remove para colocar a nova
    let msgAntiga = document.getElementById('cici-bio-msg');
    if (msgAntiga) msgAntiga.remove();

    // 1. Cria o balão visual da Ayla
    let ciciMsg = document.createElement('div');
    ciciMsg.id = 'cici-bio-msg';
    ciciMsg.innerHTML = `
        <div style="display:flex; align-items:center; gap:15px; background:rgba(10, 25, 49, 0.95); padding:15px 20px; border-radius:15px; border:2px solid ${cor}; box-shadow:0 10px 30px rgba(0,0,0,0.4); color:#fff; max-width:350px;">
            <div style="font-size:35px; animation: bounce 2s infinite;">${emoji}</div>
            <div>
                <strong style="color:${cor}; font-size:16px;">Assistente Ayla diz:</strong><br>
                <span style="font-size:14px; line-height:1.4;">${mensagemTexto}</span>
            </div>
        </div>
    `;
    ciciMsg.style.position = 'fixed';
    ciciMsg.style.bottom = '30px';
    ciciMsg.style.right = '20px';
    ciciMsg.style.zIndex = '9999';
    ciciMsg.style.transform = 'translateY(150px)';
    ciciMsg.style.opacity = '0';
    ciciMsg.style.transition = 'all 0.6s cubic-bezier(0.68, -0.55, 0.265, 1.55)';
    document.body.appendChild(ciciMsg);

    // Faz a Ayla subir na tela
    setTimeout(() => {
        ciciMsg.style.transform = 'translateY(0)';
        ciciMsg.style.opacity = '1';
    }, 100);

    // 2. A MÁGICA DA VOZ DA AYLA 🎙️
    const vozAyla = new SpeechSynthesisUtterance(mensagemTexto);
    vozAyla.lang = 'pt-BR'; 
    vozAyla.rate = 1.05; 
    vozAyla.pitch = 1.2; 
    
    window.speechSynthesis.cancel(); // Para de falar se já estiver falando
    window.speechSynthesis.speak(vozAyla);
    
    // 3. A Ayla vai embora da tela depois de 8 segundos
    setTimeout(() => {
        if (ciciMsg) {
            ciciMsg.style.transform = 'translateY(150px)';
            ciciMsg.style.opacity = '0';
            setTimeout(() => ciciMsg.remove(), 600);
        }
    }, 8000);
}
// ==================================================================
// FUNÇÃO PARA CADASTRAR A BIOMETRIA NO PAINEL DO CLIENTE
// ==================================================================
async function registarBiometria() {
    try {
        const resp = await fetch('/api/webauthn/register-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include' // 🌟 CORREÇÃO: Garante que o servidor sabe quem você é!
        });

        const options = await resp.json();

        if (options.error) {
            ciciAvisa("Não foi possível iniciar a biometria: " + options.error, "erro");
            return;
        }

        ciciAvisa("Por favor, toque no sensor de impressão digital do seu telemóvel.", "info");
        const credencial = await SimpleWebAuthnBrowser.startRegistration(options);

        const verifyResp = await fetch('/api/webauthn/register-verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // 🌟 CORREÇÃO AQUI TAMBÉM!
            body: JSON.stringify(credencial)
        });

        const result = await verifyResp.json();

        if (result.success) {
            ciciAvisa("Que máximo! A sua impressão digital foi salva com sucesso. No próximo login, já não precisará de senha!", "sucesso");
        } else {
            ciciAvisa("Ops! " + (result.error || "A digital não foi guardada. Tente novamente."), "erro");
        }
    } catch (error) {
        console.error("Erro no registo:", error);
        ciciAvisa("Ocorreu um erro ou você cancelou a leitura.", "erro");
    }
}

window.registarBiometria = registarBiometria;
// ==================================================================
// LÓGICA DO BOTÃO FLUTUANTE DA ROLETA (ARRASTAR E CLICAR)
// ==================================================================
const roletaBtn = document.getElementById('btn-roleta-flutuante');

if (roletaBtn) {
    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    // Quando o utilizador toca no botão (Telemóvel)
    roletaBtn.addEventListener('touchstart', (e) => {
        isDragging = false;
        const touch = e.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        
        const rect = roletaBtn.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;
        
        roletaBtn.style.transition = 'none'; // Tira a animação para arrastar suavemente
    });

    // Quando o utilizador arrasta o dedo
    roletaBtn.addEventListener('touchmove', (e) => {
        const touch = e.touches[0];
        
        // Se ele moveu o dedo mais de 5 pixels, consideramos que está a arrastar (e não a clicar)
        if (Math.abs(touch.clientX - startX) > 5 || Math.abs(touch.clientY - startY) > 5) {
            isDragging = true;
            e.preventDefault(); // Impede que a página role para baixo
            
            const dx = touch.clientX - startX;
            const dy = touch.clientY - startY;
            
            // Move o botão para a nova posição
            roletaBtn.style.left = `${initialLeft + dx}px`;
            roletaBtn.style.top = `${initialTop + dy}px`;
            roletaBtn.style.bottom = 'auto'; 
            roletaBtn.style.right = 'auto';
        }
    }, { passive: false });

    // Quando o utilizador levanta o dedo
    roletaBtn.addEventListener('touchend', () => {
        roletaBtn.style.transition = 'transform 0.2s'; // Devolve a animação de clique
        
        // Se ele não arrastou, então foi um CLIQUE!
        if (!isDragging) {
            abrirRoleta();
        }
    });

    // Mesma lógica para testes com o Rato no Computador
    roletaBtn.addEventListener('mousedown', (e) => {
        isDragging = false;
        startX = e.clientX;
        startY = e.clientY;
        const rect = roletaBtn.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;
        roletaBtn.style.transition = 'none';
        
        const onMouseMove = (moveEvent) => {
            if (Math.abs(moveEvent.clientX - startX) > 5 || Math.abs(moveEvent.clientY - startY) > 5) {
                isDragging = true;
                const dx = moveEvent.clientX - startX;
                const dy = moveEvent.clientY - startY;
                roletaBtn.style.left = `${initialLeft + dx}px`;
                roletaBtn.style.top = `${initialTop + dy}px`;
                roletaBtn.style.bottom = 'auto'; 
                roletaBtn.style.right = 'auto';
            }
        };
        
        const onMouseUp = () => {
            roletaBtn.style.transition = 'transform 0.2s';
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            if (!isDragging) abrirRoleta();
        };
        
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
}

// ==============================================================
// FUNÇÕES DE AÇÃO EM MASSA (ENCOMENDAS)
// ==============================================================

// Selecionar/Deselecionar Todos
function toggleAllOrderCheckboxes(source) {
    const checkboxes = document.querySelectorAll('.order-checkbox');
    checkboxes.forEach(cb => cb.checked = source.checked);
    updateBulkCounter();
}

// Atualizar o contador visual de itens selecionados
function updateBulkCounter() {
    const checkboxes = document.querySelectorAll('.order-checkbox:checked');
    const count = checkboxes.length;
    const container = document.getElementById('bulk-action-container');
    const countSpan = document.getElementById('bulk-count');
    const mestreCheckbox = document.getElementById('selectAllOrders');
    
    // Atualiza o número
    if (countSpan) countSpan.innerText = count;
    
    // Mostra ou esconde o menu de ação em massa
    if (container) {
        container.style.display = count > 0 ? 'flex' : 'none';
    }

    // Desmarca o master se nem todos estiverem marcados
    const allCheckboxes = document.querySelectorAll('.order-checkbox');
    if (mestreCheckbox && allCheckboxes.length > 0) {
        mestreCheckbox.checked = count === allCheckboxes.length;
    }
}

// ==============================================================
// FUNÇÃO: APLICAR STATUS EM MASSA (ROBUSTA)
// ==============================================================
async function applyBulkStatus() {
    const checkboxes = document.querySelectorAll('.order-checkbox:checked');
    const newStatus = document.getElementById('bulk-status-select').value;
    
    if (checkboxes.length === 0) return alert("Selecione pelo menos uma encomenda.");
    if (!newStatus) return alert("Selecione o novo status que deseja aplicar.");
    
    if (!confirm(`Tem certeza que deseja alterar o status de ${checkboxes.length} encomendas para "${newStatus}"?`)) return;

    // Pega os IDs selecionados
    const orderIds = Array.from(checkboxes).map(cb => cb.value);

    // Feedback visual no botão
    const btnAplicar = document.querySelector('#bulk-action-container button');
    if (btnAplicar) { btnAplicar.disabled = true; btnAplicar.innerText = "Atualizando..."; }

    try {
        const response = await fetch('/api/orders/bulk-update-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: orderIds, status: newStatus })
        });

        const contentType = response.headers.get("content-type");
        let data = {};
        
        if (contentType && contentType.includes("application/json")) {
            data = await response.json();
        } else {
            throw new Error(`Resposta do servidor inválida (Status: ${response.status})`);
        }
        
        if (response.ok && data.success) {
            alert(`✅ ${data.updated || orderIds.length} encomendas atualizadas com sucesso!`);
            
            // Reseta a interface
            const checkAll = document.getElementById('selectAllOrders');
            if (checkAll) checkAll.checked = false;
            
            document.getElementById('bulk-status-select').value = "";
            document.getElementById('bulk-action-container').style.display = 'none';
            
            // Recarrega a tabela de encomendas
            if (typeof loadOrders === 'function') loadOrders(); 
        } else {
            alert("⚠️ Erro do Servidor: " + (data.message || "Falha ao processar alteração."));
        }
    } catch (error) {
        console.error("Erro na atualização em massa:", error);
        alert("Erro de comunicação: " + error.message);
    } finally {
        if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.innerText = "Aplicar"; }
    }
}
// Alternar entre CNPJ e E-mail (BLINDADA 🛡️)
function togglePixKey(tipo) {
    const txt = document.getElementById('txt-chave');
    const label = document.getElementById('tipo-chave');
    const tabCnpj = document.getElementById('tab-cnpj');
    const tabEmail = document.getElementById('tab-email');

    // 🛡️ A BLINDAGEM: Se algum destes itens não existir na tela, a função aborta em silêncio sem dar erro!
    if (!txt || !label || !tabCnpj || !tabEmail) return;

    if(tipo === 'cnpj') {
        txt.innerText = '1ea4dfea-d7ed-424c-b8dc-d02fefe49687';
        label.innerText = '(Chave Pix C6 Bank)';
        tabCnpj.style.background = '#0b4da2'; tabCnpj.style.color = 'white';
        tabEmail.style.background = '#eee'; tabEmail.style.color = '#333';
    } else {
        txt.innerText = 'manecargo1@gmail.com';
        label.innerText = '(Chave E-mail)';
        tabEmail.style.background = '#0b4da2'; tabEmail.style.color = 'white';
        tabCnpj.style.background = '#eee'; tabCnpj.style.color = '#333';
    }
}
// =======================================================
// 📦 FILTRO DE LOTES (PREVINE ERRO DE REFERÊNCIA)
// =======================================================
function syncAllTabsByLot() {
    const filtro = document.getElementById('main-shipment-filter');
    if (!filtro) return;
    
    // Apenas regista no console por agora, sem dar erro vermelho na tela.
    // Futuramente, podemos colocar aqui a lógica para filtrar a tabela.
    console.log("Filtro de envio alterado para: " + filtro.value);
}
// Copiar chave manual
function copyManualPix() {
    const chave = document.getElementById('txt-chave').innerText;
    copiarTextoUniversal(chave, "Chave PIX copiada! Agora pague no seu banco e volte para enviar o comprovante.");
}

// ==========================================
// CLIENTE ENVIA COMPROVANTE PIX
// ==========================================
async function submitPixReceipt() {
    const orderIdEl = document.getElementById('pay-order-id');
    const orderId = orderIdEl ? orderIdEl.value : '';
    const fileInput = document.getElementById('pix-file-input');
    const btn = document.getElementById('btn-auto-submit-pix');
    const lbl = document.getElementById('mc-file-label');

    if (!orderId) {
        return alert('Fatura não identificada. Feche o modal e tente novamente.');
    }
    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        if (fileInput) fileInput.click();
        return alert('Por favor, selecione a foto ou PDF do comprovante antes de enviar.');
    }

    const formData = new FormData();
    formData.append('receipt', fileInput.files[0]);

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
    }

    try {
        const res = await fetch('/api/invoices/' + encodeURIComponent(orderId) + '/upload-receipt', {
            method: 'POST',
            body: formData
        });
        const rawText = await res.text();
        let data = null;
        try { data = rawText ? JSON.parse(rawText) : null; } catch (_) {}

        if (res.status === 401) {
            alert('Sua sessão expirou. Faça login novamente para enviar o comprovante.');
            return;
        }
        if (res.status === 413) {
            alert('Arquivo grande demais. Envie uma imagem ou PDF menor.');
            return;
        }
        if (res.status === 429) {
            alert('Muitos envios em sequência. Aguarde um instante e tente novamente.');
            return;
        }
        if (!res.ok || !data || !data.success) {
            const msg = (data && (data.message || data.msg || data.error)) || ('Não foi possível enviar o comprovante (erro ' + res.status + ').');
            alert('Erro: ' + msg);
            return;
        }

        alert('✅ Comprovante enviado! O administrador foi notificado e fará a conferência.');
        closePaymentModal();
        if (typeof loadClientInvoices === 'function') loadClientInvoices();
    } catch (err) {
        console.error(err);
        alert('Erro na conexão com o servidor. Tente novamente.');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-paper-plane"></i> Enviar';
        }
        if (fileInput) fileInput.value = '';
        if (lbl) lbl.innerText = 'Selecionar comprovante';
    }
}
// ==========================================
// FUNÇÃO PARA BUSCAR CLIENTE NO DROPDOWN
// ==========================================
function filtrarClientesDropdown() {
    const termo = document.getElementById('order-client-search').value.toLowerCase();
    const options = document.getElementById('order-client-select').options;
    
    for (let i = 0; i < options.length; i++) {
        const texto = options[i].text.toLowerCase();
        // Oculta quem não tem o texto digitado (exceto a primeira opção "Selecione")
        const esconder = !texto.includes(termo) && options[i].value !== "";
        options[i].hidden = esconder;
        options[i].disabled = esconder; 
    }
}
// ==========================================
// FUNÇÃO PARA BUSCAR CLIENTE NO DROPDOWN DE BOX
// ==========================================
function filtrarClientesBoxDropdown() {
    const termo = document.getElementById('box-client-search').value.toLowerCase();
    const options = document.getElementById('box-client-select').options;
    
    for (let i = 0; i < options.length; i++) {
        const texto = options[i].text.toLowerCase();
        // Oculta quem não tem o texto digitado (exceto a primeira opção "Selecione")
        const esconder = !texto.includes(termo) && options[i].value !== "";
        options[i].hidden = esconder;
        options[i].disabled = esconder; 
    }
}
// ==========================================
// FUNÇÃO PARA BUSCAR CLIENTE NO FINANCEIRO
// ==========================================
function filtrarClientesFinanceiroDropdown() {
    const termo = document.getElementById('bill-client-search').value.toLowerCase();
    const options = document.getElementById('bill-client-select').options;
    
    for (let i = 0; i < options.length; i++) {
        const texto = options[i].text.toLowerCase();
        // Oculta quem não tem o texto digitado (exceto a primeira opção)
        const esconder = !texto.includes(termo) && options[i].value !== "";
        options[i].hidden = esconder;
        options[i].disabled = esconder; 
    }
}

// ==========================================
// FUNÇÃO PARA DESFAZER A ENTREGA
// ==========================================
async function undoDelivery(code) {
    // Pede uma confirmação rápida para evitar clique sem querer
    if (!confirm(`⚠️ Tem certeza que deseja DESFAZER a entrega da encomenda ${code}? A foto atual será apagada e você terá que tirar outra.`)) return;
    
    try {
        const res = await fetch(`/api/orders/${code}/undo-delivery`, { method: 'POST' });
        const data = await res.json();
        
        if (data.success) {
            alert('🔄 Entrega desfeita! A câmera foi liberada para você tirar a foto novamente.');
            loadDeliveryList(); // Atualiza a lista na tela (o botão verde volta a aparecer)
        } else {
            alert('❌ Erro ao desfazer: ' + data.message);
        }
    } catch (err) {
        console.error(err);
        alert('❌ Erro de conexão ao tentar desfazer a entrega.');
    }
}

// ==========================================
// SISTEMA DE ENTREGA COM FOTO (POD - Base64)
// ==========================================

var pendingDeliveryCode = null;
var currentProofBase64 = null;

// Abre o modal de captura ao invés de confirmar direto
function confirmDelivery(code) {
    pendingDeliveryCode = code;
    currentProofBase64 = null;
    
    // Reseta o visual do modal
    document.getElementById('camera-input').value = '';
    document.getElementById('preview-container').style.display = 'none';
    document.getElementById('btn-submit-delivery').disabled = true;
    
    document.getElementById('delivery-modal').style.display = 'flex';
}

function closeDeliveryModal() {
    document.getElementById('delivery-modal').style.display = 'none';
    pendingDeliveryCode = null;
    currentProofBase64 = null;
}

// Quando o usuário tira a foto, converte e reduz tamanho
function previewDeliveryImage(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        // Exibe o preview
        const imgElement = document.getElementById('image-preview');
        imgElement.src = e.target.result;
        document.getElementById('preview-container').style.display = 'block';
        
        // Habilita o botão de envio
        document.getElementById('btn-submit-delivery').disabled = false;
        
        // Vamos comprimir a imagem num Canvas para não estourar o banco de dados
        const img = new Image();
        img.onload = function() {
            const canvas = document.createElement('canvas');
            const MAX_WIDTH = 600; // Reduz a resolução para caber tranquilo
            const scaleSize = MAX_WIDTH / img.width;
            canvas.width = MAX_WIDTH;
            canvas.height = img.height * scaleSize;
            
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            
            // Salva a imagem comprimida na variável global
            currentProofBase64 = canvas.toDataURL('image/jpeg', 0.6); // 60% de qualidade
        }
        img.src = e.target.result;
    }
    reader.readAsDataURL(file);
}

// Envia os dados para o servidor (Agora silencioso, o servidor se vira com o Zap)
async function submitDelivery() {
    if (!pendingDeliveryCode || !currentProofBase64) return;

    const btn = document.getElementById('btn-submit-delivery');
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
    btn.disabled = true;

    try {
        const response = await fetch(`/api/orders/${pendingDeliveryCode}/deliver`, { 
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ proofImage: currentProofBase64 }) 
        });

        if (response.ok) {
            alert("✅ Encomenda entregue! A foto foi salva e enviada automaticamente.");
            closeDeliveryModal();
            
            // 👉 A MÁGICA DA VELOCIDADE: Remove a encomenda dos dados locais na hora
            if (window.todasEncomendas) {
                window.todasEncomendas = window.todasEncomendas.filter(o => o.code !== pendingDeliveryCode);
            }
            
            // Recarrega a tabela já sem o item pesado
            loadDeliveryList(); 
        } else {
            const errorData = await response.json();
            alert("❌ Erro: " + (errorData.error || "Falha ao registrar"));
            btn.innerHTML = 'Confirmar Entrega';
            btn.disabled = false;
        }
    } catch (err) {
        console.error("Erro na requisição:", err);
        alert("Erro de conexão com o servidor.");
        btn.innerHTML = 'Confirmar Entrega';
        btn.disabled = false;
    }
}
// ==========================================
// ETIQUETA SIMPLES DE IDENTIFICAÇÃO DE BOX (100x150mm) - VERSÃO MOBILE FRIENDLY
// ==========================================
function printSimpleBoxLabel(boxCode) {
    // 1. Força a primeira letra a ser maiúscula (ex: "box 1" vira "Box 1")
    let formattedBoxCode = boxCode;
    if (formattedBoxCode && formattedBoxCode.toLowerCase().startsWith('box ')) {
        formattedBoxCode = 'Box ' + formattedBoxCode.substring(4);
    }

    const htmlContent = `
        <html>
        <head>
            <title>Etiqueta Simples - ${formattedBoxCode}</title>
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <style>
                @import url('https://fonts.googleapis.com/css2?family=Roboto:wght@400;700;900&display=swap');
                
                /* Configuração EXATA para impressora térmica de etiquetas 100x150mm */
                @page {
                    size: 100mm 150mm;
                    margin: 0;
                }
                
                body { 
                    font-family: 'Roboto', sans-serif; 
                    margin: 0; 
                    padding: 0;
                    display: flex; 
                    flex-direction: column;
                    align-items: center; 
                    background-color: #f4f4f4; 
                }

                /* Aviso para quem está no celular */
                .mobile-warning {
                    background-color: #ff9800;
                    color: white;
                    padding: 15px;
                    text-align: center;
                    width: 100%;
                    font-weight: bold;
                    margin-bottom: 20px;
                    box-sizing: border-box;
                }

                @media print {
                    .mobile-warning { display: none !important; }
                    body { background: white; display: block; }
                }

                .label-container { 
                    width: 96mm; 
                    height: 146mm; 
                    background: white; 
                    border: 2mm solid #000; 
                    border-radius: 4mm;
                    box-sizing: border-box;
                    display: flex; 
                    flex-direction: column; 
                    padding: 5mm;
                    position: relative;
                    margin-top: 10px;
                }

                /* Cabeçalho - Nome da Agência */
                .header {
                    text-align: center;
                    border-bottom: 1.5mm solid #000;
                    padding-bottom: 5mm;
                    margin-bottom: 5mm;
                }
                .agency-name { 
                    font-size: 24px; 
                    text-transform: uppercase; 
                    font-weight: 900; 
                    letter-spacing: 2px;
                    color: #000;
                }
                .subtitle {
                    font-size: 12px;
                    text-transform: uppercase;
                    color: #444;
                    font-weight: 700;
                    margin-top: 2px;
                }

                /* Centro - O Destaque do BOX */
                .box-highlight {
                    flex-grow: 1;
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                    align-items: center;
                    background-color: #000;
                    color: #fff;
                    border-radius: 3mm;
                    padding: 10mm;
                    margin-bottom: 5mm;
                }
                .box-text { 
                    font-size: 20px; 
                    font-weight: 700; 
                    letter-spacing: 5px;
                    margin-bottom: -5px;
                }
                .box-code { 
                    font-size: 48px; 
                    font-weight: 900; 
                    line-height: 1.1;
                    text-align: center;
                }

                /* Rodapé - "Código de barras" fake e infos */
                .footer {
                    text-align: center;
                    border-top: 1mm dashed #000;
                    padding-top: 5mm;
                }
                .barcode-lines {
                    height: 30px;
                    width: 80%;
                    margin: 0 auto 5px auto;
                    background: repeating-linear-gradient(
                        90deg,
                        #000,
                        #000 2px,
                        transparent 2px,
                        transparent 4px,
                        #000 4px,
                        #000 7px,
                        transparent 7px,
                        transparent 9px
                    );
                }
                .footer-text {
                    font-size: 10px;
                    font-weight: 700;
                    color: #000;
                }

                /* Ajustes finais para a hora de imprimir */
                @media print {
                    .label-container { border: 1.5mm solid #000; margin: 0; }
                    .box-highlight { 
                        -webkit-print-color-adjust: exact; 
                        print-color-adjust: exact; 
                    }
                }
            </style>
        </head>
        <body>
            <div class="mobile-warning">
                Se a janela de impressão não abrir sozinha, use o menu do seu navegador (três pontinhos) e clique em "Compartilhar" > "Imprimir" ou "Salvar como PDF".<br><br>
                <button onclick="window.print()" style="padding: 10px 20px; margin-top:10px; font-weight:bold; cursor:pointer;">IMPRIMIR AGORA</button>
            </div>

            <div class="label-container">
                <div class="header">
                    <div class="agency-name">Mané Cargo</div>
                    <div class="subtitle">Logística & Encomendas</div>
                </div>

                <div class="box-highlight">
                    <div class="box-text">IDENTIFICAÇÃO</div>
                    <div class="box-code">${formattedBoxCode}</div>
                </div>

                <div class="footer">
                    <div class="barcode-lines"></div>
                    <div class="footer-text">REF: ${formattedBoxCode}</div>
                </div>
            </div>
            
            <script>
                // Tenta abrir a impressão automaticamente
                window.onload = function() { 
                    setTimeout(() => {
                        window.print(); 
                    }, 1000);
                }
            </script>
        </body>
        </html>
    `;

    // Para celular, a melhor abordagem é abrir na MESMA janela ou usar um iframe.
    // Usar uma nova janela no mobile frequentemente quebra. 
    // Aqui, vamos tentar abrir uma nova aba simples sem tentar forçar tamanhos.
    const printWindow = window.open('', '_blank');
    if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(htmlContent);
        printWindow.document.close();
    } else {
        alert("O seu navegador bloqueou a abertura da etiqueta. Por favor, permita pop-ups para este site.");
    }
}

// ==========================================
// CARREGAR DADOS DO CLIENTE NO CABEÇALHO VIP
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
    // Só executa se estivermos na página do cliente
    if (document.getElementById('vip-profile-img')) {
        try {
            const res = await fetch('/api/check-session');
            const data = await res.json();
            
            if (data.loggedIn && data.user) {
                // Atualiza o nome de boas-vindas
                const nameDisplay = document.getElementById('user-name-display');
                if (nameDisplay) nameDisplay.innerText = data.user.name.split(' ')[0]; // Mostra só o primeiro nome

                // Atualiza a foto de perfil no cabeçalho e na aba perfil
                if (data.user.profile_pic && data.user.profile_pic !== 'default.png') {
                    const imgUrl = data.user.profile_pic.startsWith('http') 
                        ? data.user.profile_pic 
                        : '/uploads/' + data.user.profile_pic;
                    
                    document.getElementById('vip-profile-img').src = imgUrl;
                    
                    const profileImg = document.getElementById('profile-img-display');
                    if(profileImg) profileImg.src = imgUrl;
                }
            }
        } catch (error) {
            console.error("Erro ao carregar sessão para o cabeçalho:", error);
        }
    }
});
// ==============================================================
// 🌟 SISTEMA INTELIGENTE DE NOTIFICAÇÕES (COM CONFIRMAÇÃO DE LEITURA)
// ==============================================================

let tentativasAssistente = 0;
let assistenteInterval = setInterval(iniciarAssistente, 2000);

// Variáveis para guardar o que está pendente atualmente
let currentPendingOrdersIds = "";
let currentPendingInvoicesIds = "";

async function iniciarAssistente() {
    tentativasAssistente++;

    // Aguarda o usuário ser carregado
    if (typeof currentUser === 'undefined' || !currentUser) {
        if (tentativasAssistente > 10) clearInterval(assistenteInterval);
        return;
    }

    clearInterval(assistenteInterval);

    // Se não for cliente, aborta silenciosamente
    if (currentUser.role !== 'client') return;

    let alertas = [];
    let mostrarBolinhaOrders = false;
    let mostrarBolinhaInvoices = false;
    let countOrders = 0;
    let countInvoices = 0;

    // 1. Checar Encomendas
    try {
        const res = await fetch('/api/orders');
        if (res.ok) {
            const orders = await res.json();
            const pendentes = orders.filter(o => o.status !== 'Entregue' && o.status !== 'Avaria');
            countOrders = pendentes.length;
            
            // Salva os IDs de tudo que está pendente hoje para comparar com o que ele já viu
            currentPendingOrdersIds = pendentes.map(o => o.id).sort().join(',');
            const lidos = localStorage.getItem('lido_orders') || "";

            // Só mostra a bolinha se houver encomendas E se for diferente do que ele já tinha visto
            if (countOrders > 0 && currentPendingOrdersIds !== lidos) {
                mostrarBolinhaOrders = true;
                alertas.push(`📦 Você tem <b>${countOrders} encomenda(s)</b> a caminho. <a href="#" onclick="showTab('orders')" style="color:#007bff; text-decoration:none;"><b>Rastrear agora ➔</b></a>`);
            }
        }
    } catch(e) {}

    // 2. Checar Faturas
    try {
        // ROTA CORRIGIDA DE VERDADE AGORA!
        const invEndpoint = (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client') ? '/api/invoices/my_invoices' : '/api/invoices';
        const res = await fetch(invEndpoint);
        if (res.ok) {
            const invoices = await res.json();
            const pendentes = invoices.filter(i => i.status === 'pending');
            countInvoices = pendentes.length;

            currentPendingInvoicesIds = pendentes.map(i => i.id).sort().join(',');
            const lidos = localStorage.getItem('lido_invoices') || "";

            // Só mostra a bolinha se houver faturas E se for diferente do que ele já tinha visto
            if (countInvoices > 0 && currentPendingInvoicesIds !== lidos) {
                mostrarBolinhaInvoices = true;
                alertas.push(`🚨 Atenção: Você tem <b>${countInvoices} fatura(s) pendente(s)</b>! <a href="#" onclick="showTab('invoices')" style="color:#dc3545; text-decoration:none;"><b>[ Pagar Agora ]</b></a>`);
            }
        }
    } catch(e) {}

    // === INJETAR NA TELA ===
    if (mostrarBolinhaOrders) atualizarBolinhaMenu('orders', countOrders);
    if (mostrarBolinhaInvoices) atualizarBolinhaMenu('invoices', countInvoices);
    
    mostrarCardAvisos(alertas);
}

// Cria a bolinha vermelha no menu
function atualizarBolinhaMenu(tabName, count) {
    const menuBtn = document.querySelector(`li[onclick*="${tabName}"], a[onclick*="${tabName}"]`);
    if (!menuBtn) return;

    const oldBadge = menuBtn.querySelector('.smart-badge');
    if (oldBadge) oldBadge.remove();

    if (count > 0) {
        // Agora a bolinha tem um ID para podermos apagá-la no clique
        menuBtn.innerHTML += `<span class="smart-badge" id="badge-${tabName}" style="background:#dc3545; color:white; border-radius:50%; padding:2px 6px; font-size:11px; margin-left:8px; font-weight:bold; box-shadow:0 0 5px rgba(220,53,69,0.5); vertical-align: top; animation: pulse 2s infinite;">${count}</span>`;
    }
}

// Cria o Card Amarelo na tela Início
function mostrarCardAvisos(alertas) {
    let container = document.getElementById('smart-alerts-container');
    
    if (!container) {
        const dashboardTab = document.getElementById('dashboard');
        if (!dashboardTab) return;
        container = document.createElement('div');
        container.id = 'smart-alerts-container';
        dashboardTab.insertBefore(container, dashboardTab.firstChild);
    }

    if (alertas.length === 0) {
        container.innerHTML = '';
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';
    let html = `
    <div style="background: #fff3cd; border-left: 5px solid #ffc107; padding: 15px; margin-bottom: 20px; border-radius: 6px; box-shadow: 0 2px 10px rgba(0,0,0,0.05);">
        <h4 style="margin-top:0; color: #856404; font-size: 16px; margin-bottom: 10px;">
            <i class="fas fa-bell"></i> <b>Assistente Mané Cargo:</b>
        </h4>
        <ul style="margin-bottom:0; color: #856404; line-height: 1.8; list-style-type: none; padding-left: 0;">`;
    
    alertas.forEach(alerta => html += `<li style="margin-bottom: 8px; font-size: 14px;">${alerta}</li>`);
    html += `</ul></div>`;
    
    container.innerHTML = html;
}

// ==============================================================
// 🕵️ MÁGICA PARA ESCONDER AS NOTIFICAÇÕES AO CLICAR NA ABA
// ==============================================================
document.addEventListener('click', (e) => {
    // 1. O cliente clicou em "Encomendas"?
    const clicouOrders = e.target.closest('[onclick*="orders"]');
    if (clicouOrders && currentPendingOrdersIds) {
        // Salva na memória que ele já abriu e leu!
        localStorage.setItem('lido_orders', currentPendingOrdersIds);
        
        // Remove a bolinha instantaneamente
        const badge = document.getElementById('badge-orders');
        if (badge) badge.remove();
        
        // Dá um refresh no robô para limpar o card amarelo também
        setTimeout(iniciarAssistente, 100); 
    }

    // 2. O cliente clicou em "Faturas"?
    const clicouInvoices = e.target.closest('[onclick*="invoices"]');
    if (clicouInvoices && currentPendingInvoicesIds) {
        // Salva na memória
        localStorage.setItem('lido_invoices', currentPendingInvoicesIds);
        
        // Remove a bolinha instantaneamente
        const badge = document.getElementById('badge-invoices');
        if (badge) badge.remove();

        // Dá um refresh no robô para limpar o card amarelo
        setTimeout(iniciarAssistente, 100);
    }
});
// Abre o popup pro cliente digitar
function openReceiverModal(boxId, currentName, currentDoc) {
    document.getElementById('rec-box-id').value = boxId;
    document.getElementById('rec-name').value = currentName !== 'null' ? currentName : '';
    document.getElementById('rec-doc').value = currentDoc !== 'null' ? currentDoc : '';
    document.getElementById('modal-receiver').style.display = 'flex';
}

// Salva e manda pro servidor
async function saveReceiver(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.innerText = "Salvando...";
    
    const data = {
        box_id: document.getElementById('rec-box-id').value,
        receiver_name: document.getElementById('rec-name').value,
        receiver_doc: document.getElementById('rec-doc').value
    };

    try {
        const res = await fetch('/api/boxes/set-receiver', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        const json = await res.json();
        
        if(json.success) {
            closeModal('modal-receiver');
            alert("✅ Destinatario salvo com sucesso! O nome já sairá no recibo.");
            loadBoxes(); // Atualiza a tabela pra ficar verde!
        } else {
            alert("Erro: " + json.msg);
        }
    } catch(err) {
        alert("Erro de conexão.");
    }
    btn.innerText = "Salvar Destinatario";
}
// --- CARREGAR E SOMAR OS ITENS DA LISTA DE EMBARQUE ---
async function loadManifest() {
    const tbody = document.getElementById('manifest-list');
    if (!tbody) return;
    const esc = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px;">Carregando lista de embarque... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        const res = await fetch('/api/manifest');
        if (res.status === 401) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b91c1c;">Sessão expirada. Faça login novamente.</td></tr>';
            return;
        }
        if (res.status === 403) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b91c1c;">Acesso restrito à equipe.</td></tr>';
            return;
        }
        if (res.status === 429) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b45309;">Muitos acessos simultâneos. Aguarde alguns segundos.</td></tr>';
            return;
        }
        if (!res.ok) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b91c1c;">Erro ' + Number(res.status) + ' ao carregar lista de embarque.</td></tr>';
            return;
        }
        const json = await res.json();
        if (!json || !json.success || !Array.isArray(json.data)) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b91c1c;">Não foi possível carregar a lista de embarque.</td></tr>';
            return;
        }

        const filterSelect = document.getElementById('manifest-lote-filter');
        const loteSelecionado = filterSelect ? filterSelect.value : 'Todos';
        if (filterSelect) {
            const lotesUnicos = [...new Set(json.data.map(row => String((row && row.lote) || 'Sem Lote')))].sort();
            if (filterSelect.options.length <= 1) {
                let htmlFiltro = '<option value="Todos">📦 Todos os Envios</option>';
                lotesUnicos.forEach(l => {
                    htmlFiltro += '<option value="' + esc(l) + '">✈️ ' + esc(l) + '</option>';
                });
                filterSelect.innerHTML = htmlFiltro;
                filterSelect.value = (loteSelecionado && (loteSelecionado === 'Todos' || lotesUnicos.includes(loteSelecionado))) ? loteSelecionado : 'Todos';
            }
        }

        let dadosFiltrados = json.data;
        if (loteSelecionado !== 'Todos') {
            dadosFiltrados = dadosFiltrados.filter(row => String((row && row.lote) || 'Sem Lote') === loteSelecionado);
        }

        const itemMap = {};
        dadosFiltrados.forEach(row => {
            if (!row || !row.items) return;
            String(row.items).split(/,|\n/).forEach(item => {
                const cleanItem = item.trim();
                if (!cleanItem) return;
                const match = cleanItem.match(/^(\d+)\s*(.*)$/) || cleanItem.match(/^(.*)\s+(\d+)$/);
                let qtd = 1;
                let nome = cleanItem;
                if (match) {
                    if (!isNaN(match[1]) && match[1] !== '') {
                        qtd = parseInt(match[1], 10);
                        nome = match[2];
                    } else {
                        qtd = parseInt(match[2], 10);
                        nome = match[1];
                    }
                }
                nome = String(nome || '').trim().toUpperCase() || 'ITENS DIVERSOS';
                itemMap[nome] = (itemMap[nome] || 0) + (isNaN(qtd) ? 1 : qtd);
            });
        });

        const keys = Object.keys(itemMap).sort();
        if (keys.length === 0) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#64748b;">Nenhum produto encontrado para o filtro: ' + esc(loteSelecionado) + '.</td></tr>';
            return;
        }

        let totalGeral = 0;
        let htmlBuffer = '';
        keys.forEach(nome => {
            const qtd = itemMap[nome];
            totalGeral += qtd;
            htmlBuffer += '<tr>'
                + '<td style="text-align:center; font-weight:bold; font-size:16px; color:#d32f2f;">' + Number(qtd) + '</td>'
                + '<td style="font-weight:bold; color:#0b4da2;">' + esc(nome) + '</td>'
                + '</tr>';
        });
        htmlBuffer += '<tr style="background-color:#e9ecef;">'
            + '<td style="text-align:center; font-weight:900; font-size:18px;">' + Number(totalGeral) + '</td>'
            + '<td style="font-weight:900; font-size:18px;">TOTAL DE ITENS</td>'
            + '</tr>';
        tbody.innerHTML = htmlBuffer;
    } catch (err) {
        console.error('Erro ao carregar manifesto:', err);
        tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; padding:18px; color:#b91c1c;">Erro de conexão ao carregar lista de embarque.</td></tr>';
    }
}
// --- BAIXAR PDF DA LISTA DE EMBARQUE ---
function printManifestPDF() {
    const area = document.getElementById('print-manifest-area').innerHTML;
    const dataHoje = new Date().toLocaleDateString('pt-BR');
    
    // Cria uma tela de impressão rápida e bonita
    const janela = window.open('', '', 'width=800,height=600');
    janela.document.write(`
        <html>
        <head>
            <title>Manifesto de Carga - Mané Cargo</title>
            <style>
                body { font-family: Arial, sans-serif; padding: 20px; }
                h1 { text-align: center; color: #0b4da2; margin-bottom: 5px; }
                p { text-align: center; color: #666; margin-top: 0; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; }
                th, td { border: 1px solid #ddd; padding: 10px; text-align: left; }
                th { background-color: #0b4da2; color: white; }
                .center { text-align: center; }
            </style>
        </head>
        <body>
            <h1>MANIFESTO DE CARGA - MANÉ CARGO</h1>
            <p>Gerado em: ${dataHoje}</p>
            ${area}
        </body>
        </html>
    `);
    janela.document.close();
    janela.focus();
    setTimeout(() => { janela.print(); janela.close(); }, 500);
}

// --- NOVO BOTÃO DE BAIXAR EXCEL INTELIGENTE ---
function exportManifestExcel() {
    const filterSelect = document.getElementById('manifest-lote-filter');
    const lote = filterSelect ? filterSelect.value : 'Todos';
    
    // Manda o lote na URL para o servidor!
    window.location.href = '/api/export/smart-excel?lote=' + encodeURIComponent(lote);
}
// ==========================================
// FUNÇÃO PARA EXCLUIR CLIENTE (ADMIN)
// ==========================================
async function excluirCliente(id, nome) {
    // Confirmação de segurança dupla para não apagar sem querer
    const confirmacao = confirm(`⚠️ ATENÇÃO!\n\nTem certeza absoluta que deseja excluir o cadastro de "${nome}"?\n\nEsta ação apagará o acesso deste cliente e NÃO pode ser desfeita!`);
    
    if (!confirmacao) {
        return; // Se o admin clicar em "Cancelar", não faz nada
    }

    try {
        const res = await fetch(`/api/admin/clients/${id}`, {
            method: 'DELETE'
        });
        
        const data = await res.json();

        if (data.success) {
            alert("✅ " + data.msg);
            loadClients(); // Atualiza a tabela imediatamente tirando o cliente da tela
        } else {
            alert("❌ Erro: " + data.msg);
        }
    } catch (err) {
        console.error("Erro ao tentar excluir:", err);
        alert("Erro na conexão com o servidor. Tente novamente.");
    }
}
// ==========================================
// FUNÇÕES NOVAS PARA FACILITAR O ENVIO DO PIX
// ==========================================

// 1. Faz o auto-envio assim que o cliente escolhe a foto
function handleAutoSubmitPix() {
    const fileInput = document.getElementById('pix-file-input');
    
    // Se o cliente realmente escolheu um arquivo
    if (fileInput.files.length > 0) {
        const btn = document.getElementById('btn-auto-submit-pix');
        
        // Dá um "feedback" visual pro cliente saber que está indo
        if(btn) {
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ENVIANDO...';
            btn.style.opacity = '0.7';
            btn.disabled = true;
        }
        
        // Chama a sua função original que faz a gravação no sistema
        submitPixReceipt();
    }
}

// 2. Monta a mensagem para o WhatsApp automático
function sendPixViaWhatsApp() {
    const orderId = document.getElementById('pay-order-id').value;
    
    // ⚠️ ATENÇÃO: COLOQUE O NÚMERO DE WHATSAPP DA SUA EMPRESA AQUI ABAIXO ⚠️
    // Apenas números, com o código do país (55 para Brasil) e DDD.
    const numeroWhatsApp = String((window.maneCargoCompanyCfg||{}).support_whatsapp||"").replace(/\D/g,""); 
    
    const textoMensagem = encodeURIComponent(`Olá! Tive dificuldade de anexar no site, então estou enviando por aqui o comprovante de pagamento da minha encomenda/fatura #${orderId}. Segue a foto abaixo:`);
    
    window.open(`https://wa.me/${numeroWhatsApp}?text=${textoMensagem}`, '_blank');
}
// ==============================================================
// 🌟 RECEPTOR DE COMPROVANTES DIRETOS DO BANCO (VIA SERVIDOR)
// ==============================================================
window.addEventListener('DOMContentLoaded', async () => {
    const urlParams = new URLSearchParams(window.location.search);
    const sharedFile = urlParams.get('shared_file'); // O servidor mandou o nome da foto aqui!
    
    // Se a URL tiver o nome do arquivo, é porque o cliente acabou de voltar do Banco!
    if (sharedFile) {
        // 1. Lembra qual fatura o cliente estava pagando
        const invoiceId = localStorage.getItem('fatura_pendente_id');
        
        if (!invoiceId) {
            alert('⚠️ Recebemos o comprovante, mas a fatura não foi encontrada na memória. Por favor, anexe manualmente no painel.');
            window.location.href = '/dashboard-client.html';
            return;
        }

        alert("🔄 Recebemos a foto do seu banco! Finalizando o envio para a Mané Cargo...");

        try {
            // 2. Avisa o servidor para colar a foto na Fatura certa
            const res = await fetch(`/api/invoices/${invoiceId}/link-shared-receipt`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filename: sharedFile })
            });
            
            const data = await res.json();

            if (data.success) {
                alert("✅ Comprovante enviado e vinculado com sucesso! O administrador já foi notificado.");
                
                // Limpa a memória pra não bugar a próxima
                localStorage.removeItem('fatura_pendente_id');
                
                // Limpa a URL e recarrega a página
                window.location.href = '/dashboard-client.html';
            } else {
                alert("❌ Erro ao vincular comprovante: " + data.message);
                window.location.href = '/dashboard-client.html';
            }
        } catch (erro) {
            alert("❌ Erro de conexão com o sistema.");
            window.location.href = '/dashboard-client.html';
        }
    }
});
// ==========================================
// CICÍ: ANÚNCIO DA NOVIDADE DE COMPARTILHAMENTO DE COMPROVANTE
// ==========================================
setTimeout(() => {
    // 1. Verifica se quem está logado é realmente um cliente
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'client') {
        
        // 2. 🧠 MEMÓRIA DA CICÍ: Só avisa se ainda não avisou nesta visita
        if (sessionStorage.getItem('ciciNovidadeShare') !== 'sim') {
            sessionStorage.setItem('ciciNovidadeShare', 'sim'); // Grava que já avisou
            
            // 3. Verifica se a Ayla está pronta para falar
            if (typeof CiciAI !== 'undefined') {
                // Se a janela da Ayla estiver fechada, ela abre sozinha
                if (!CiciAI.isOpen) CiciAI.toggle();
                
                // 4. A mensagem animada explicando como funciona!
                const mensagemNovidade = "🚀 <b>NOVIDADE INCRÍVEL!</b><br><br>" +
                                         "Agora ficou muito mais fácil enviar seus comprovantes!<br><br>" +
                                         "Ao fazer o pagamento no aplicativo do seu banco, basta clicar no botão de <b>Compartilhar</b> e escolher o ícone da <b>Mané Cargo</b>.<br><br>" +
                                         "O comprovante entra direto no nosso sistema e vai para o administrador aprovar sua caixa na hora! Legal, né? ✨";
                
                CiciAI.addMessage(mensagemNovidade, "cici");
            }
        }
    }
}, 6000); // ⏳ Ela espera 6 segundos após o aplicativo carregar para dar a notícia!
// ============================================================
// FUNÇÃO DE PESQUISA (CORRIGIDA PARA AS 3 TABELAS 🐞✅)
// ============================================================
function filterInvoices() {
    const input = document.getElementById('search-invoices');
    const filter = input.value.toLowerCase();
    
    // Agora o sistema pesquisa nas 3 tabelas de uma vez!
    const tabelas = [
        document.getElementById('invoices-review-list'),
        document.getElementById('invoices-pending-list'),
        document.getElementById('invoices-paid-list')
    ];

    tabelas.forEach(tbody => {
        if (!tbody) return;
        const rows = tbody.getElementsByTagName('tr');

        for (let i = 0; i < rows.length; i++) {
            const rowText = rows[i].textContent.toLowerCase();
            if (rowText.includes(filter)) {
                rows[i].style.display = '';
            } else {
                rows[i].style.display = 'none';
            }
        }
    });
}

// ==========================================
// VALIDAÇÃO RIGOROSA DE CADASTRO
// ==========================================
function validarDadosCadastro(nome, email, telefone) {
    // 1. Verifica se a pessoa botou email no lugar do nome (se tem '@' ou '.com' no nome)
    if (nome.includes('@') || nome.toLowerCase().includes('.com')) {
        alert("❌ O campo NOME está incorreto. Por favor, digite seu Nome e Sobrenome, não o seu email.");
        return false;
    }

    // Exige pelo menos nome e sobrenome (duas palavras)
    if (nome.trim().split(' ').length < 2) {
        alert("❌ Por favor, digite seu Nome e Sobrenome completos.");
        return false;
    }

    // 2. Verifica se o email é realmente um email válido
    const regexEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!regexEmail.test(email)) {
        alert("❌ O EMAIL digitado é inválido. Digite um email correto (Ex: nome@gmail.com ou nome@hotmail.com).");
        return false;
    }

    // 3. Verifica se o telefone tem um tamanho mínimo aceitável (ignora espaços e traços)
    const apenasNumeros = telefone.replace(/\D/g, ''); 
    if (apenasNumeros.length < 8) {
        alert("❌ O número de CELULAR parece estar incompleto ou incorreto. Por favor, corrija.");
        return false;
    }

    return true; // Se passou por tudo, os dados estão ótimos!
}

// ==========================================
// INTERCEPTANDO O BOTÃO DE CADASTRAR
// ==========================================
const formCadastro = document.getElementById('register-form');

// 🛡️ O ESCUDO: Só executa isso se a pessoa estiver na tela de cadastro!
if (formCadastro) {
    formCadastro.addEventListener('submit', function(event) {
        event.preventDefault(); // Impede o envio automático para podermos verificar

        const nomeInput = document.getElementById('reg-name').value;
        const emailInput = document.getElementById('reg-email').value;
        const telefoneInput = document.getElementById('reg-phone').value;

        // Chama o Guarda-Costas
        const dadosEstaoCorretos = validarDadosCadastro(nomeInput, emailInput, telefoneInput);

        if (dadosEstaoCorretos) {
            // AQUI VOCÊ CONTINUA O CADASTRO NORMALMENTE
            // Exemplo: enviarDadosParaOBanco();
            console.log("Tudo certo! Criando a conta...");
            
            // Se você já tem uma função que cadastra, chame ela aqui!
        }
    });
}
// ==========================================
// GERAR PDF BEM DESENHADO DAS FATURAS
// ==========================================
async function downloadInvoicesPDF() {
    // Pega as ferramentas do jsPDF
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'pt', 'a4'); // Retrato, pontos, tamanho A4

    // Título do Documento
    doc.setFontSize(18);
    doc.setTextColor(10, 25, 49); // Azul escuro do seu sistema
    doc.text("Relatório de Status de Pagamentos", 40, 40);
    
    // Subtítulo com a data
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text("Gerado em: " + new Date().toLocaleString('pt-BR'), 40, 55);

    try {
        // Busca os dados fresquinhos do servidor
        const res = await fetch('/api/invoices/list');
        const list = await res.json();

        // Prepara os dados para colocar na tabela
        const tableData = list.map(inv => {
            let statusText = '';
            if(inv.status === 'approved' || inv.status === 'paid') statusText = 'PAGO';
            else if(inv.status === 'in_review') statusText = 'EM ANALISE';
            else if(inv.status === 'pending') statusText = 'PENDENTE';
            else statusText = 'CANCELADO';

            const refCode = inv.order_code || inv.raw_order || inv.box_code || 'Sem Ref.';
            const valorFormatado = parseFloat(inv.amount || 0).toFixed(2);

            // Retorna a linha da tabela
            return [
                refCode,
                inv.client_name || '-',
                inv.box_code || '-',
                `R$ ${valorFormatado}`,
                statusText
            ];
        });

        // Desenha a tabela com design profissional
        doc.autoTable({
            startY: 70, // Começa abaixo do título
            head: [['Ref.', 'Cliente', 'Box', 'Valor', 'Status']],
            body: tableData,
            theme: 'grid',
            headStyles: { fillColor: [10, 25, 49], textColor: [255, 255, 255], fontStyle: 'bold' }, // Cabeçalho azul marinho
            alternateRowStyles: { fillColor: [240, 248, 255] }, // Linhas zebradas azul clarinho
            styles: { fontSize: 10, cellPadding: 5 },
            didParseCell: function(data) {
                // Colore apenas o texto da coluna de Status (índice 4)
                if (data.section === 'body' && data.column.index === 4) {
                    if (data.cell.raw === 'PAGO') {
                        data.cell.styles.textColor = [0, 128, 0]; // Verde
                        data.cell.styles.fontStyle = 'bold';
                    } else if (data.cell.raw === 'EM ANALISE') {
                        data.cell.styles.textColor = [0, 0, 255]; // Azul
                        data.cell.styles.fontStyle = 'bold';
                    } else if (data.cell.raw === 'PENDENTE') {
                        data.cell.styles.textColor = [255, 140, 0]; // Laranja
                        data.cell.styles.fontStyle = 'bold';
                    } else if (data.cell.raw === 'CANCELADO') {
                        data.cell.styles.textColor = [255, 0, 0]; // Vermelho
                    }
                }
            }
        });

        // Baixa o arquivo para o computador
        doc.save("Relatorio_Pagamentos.pdf");

    } catch(err) {
        console.error("Erro ao gerar PDF:", err);
        alert("Erro ao buscar os dados para o PDF. Tente novamente.");
    }
}
// ==========================================
// FUNÇÃO PARA FILTRAR ENCOMENDAS NA ABA VÍDEO
// ==========================================
function filterVideoClients() {
    // Pega o que foi digitado no campo de busca e transforma tudo em minúsculo
    const input = document.getElementById("video-client-search");
    const filter = input.value.toLowerCase();
    
    // Pega a lista de opções dentro do select
    const select = document.getElementById("video-client-select");
    const options = select.getElementsByTagName("option");

    // Passa por todas as opções da lista (começando do 1 para pular o "Selecione...")
    for (let i = 1; i < options.length; i++) {
        const txtValue = options[i].textContent || options[i].innerText;
        
        // Se o texto da opção tiver o que foi digitado, mostra. Se não, esconde.
        if (txtValue.toLowerCase().indexOf(filter) > -1) {
            options[i].style.display = "";
        } else {
            options[i].style.display = "none";
        }
    }

    // Se a opção que estava selecionada for escondida, limpa a seleção
    if (select.selectedIndex > 0 && options[select.selectedIndex].style.display === "none") {
        select.value = "";
        checkVideoPermission(); // Chama sua função original para desativar o botão de câmera
    }
}
// ==========================================
// RADAR DO MANÉ: ESCUTANDO A CICÍ (RODA A CADA 5 SEGS)
// ==========================================
setInterval(async () => {
    try {
        const res = await fetch('/api/cici-avisos');
        const data = await res.json();
        
        if (data.avisos && data.avisos.length > 0) {
            data.avisos.forEach(mensagemHtml => {
                // Toca um sonzinho de notificação (Opcional, se você tiver um áudio)
                // new Audio('/sons/alerta.mp3').play().catch(()=>console.log("Sem som"));
                
                // Exibe a mensagem da Ayla na tela usando um Toast ou Alert estilizado
                mostrarAlertaDaAyla(mensagemHtml);
            });
        }
    } catch (err) {
        // Ignora erros silenciosamente para não atrapalhar o Mané se a net cair
    }
}, 5000);

// Função para desenhar a mensagem na tela
function mostrarAlertaDaAyla(htmlContent) {
    const alerta = document.createElement('div');
    alerta.style.cssText = "position:fixed; top:20px; right:20px; background:rgba(10, 25, 49, 0.95); border:2px solid #009ee3; color:#fff; padding:20px; border-radius:10px; box-shadow:0 10px 25px rgba(0,0,0,0.5); z-index:9999; max-width:350px; animation: slideIn 0.5s;";
    
    alerta.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
            <div style="font-size:30px; margin-right:15px;">🤖</div>
            <div style="flex-grow:1; font-size:14px; line-height:1.5;">${htmlContent}</div>
            <button onclick="this.parentElement.parentElement.remove()" style="background:none; border:none; color:#ff4d4d; font-size:18px; cursor:pointer; margin-left:10px; font-weight:bold;">X</button>
        </div>
    `;
    
    document.body.appendChild(alerta);

    // Some sozinho depois de 30 segundos se o Mané não clicar
    setTimeout(() => {
        if(document.body.contains(alerta)) alerta.remove();
    }, 30000);
}
// Função para rolar as abas do menu
function scrollNav(amount) {
    // Busca o menu que está na tela atual
    const nav = document.querySelector('.nav-links');
    if (nav) {
        nav.scrollBy({ left: amount, behavior: 'smooth' });
    }
}
// ==========================================
// PREENCHE A CAIXA DE LOTES NA ABA ETIQUETAS
// ==========================================
async function loadLabelLots() {
    const select = document.getElementById('label-lot-filter');
    if (!select) return;
    try {
        const res = await fetch('/api/shipments/list'); // Puxa os embarques
        const lots = await res.json();
        
        let html = '<option value="">📦 Todos os Envios/Lotes</option>';
        lots.forEach(lot => {
            html += `<option value="${lot.id}">✈️ ${lot.code} - ${lot.type}</option>`;
        });
        select.innerHTML = html;
    } catch(e) {
        console.error("Erro ao carregar lotes para etiquetas:", e);
    }
}

// Faz os lotes carregarem assim que a tela abre
document.addEventListener('DOMContentLoaded', () => {
    loadLabelLots();
});
// ==============================================================
// PREENCHE O "SELETOR MESTRE" DE LOTES NO PAINEL DO CLIENTE
// ==============================================================
async function populateClientMainFilter() {
    const mainFilter = document.getElementById('main-shipment-filter');
    
    // Só executa se o seletor existir na tela e se for o cliente logado
    if (!mainFilter || !currentUser || currentUser.role !== 'client') return; 

    try {
        // Puxa as caixas para descobrir quais lotes esse cliente tem
        const response = await fetch('/api/boxes');
        const list = await response.json();
        
        // Separa só as caixas que pertencem ao cliente logado
        const caixasDoCliente = list.filter(b => b.client_id === currentUser.id);

        // Extrai os nomes dos lotes, remove duplicados e tira os vazios
        const lotesUnicos = [...new Set(caixasDoCliente.map(b => b.lote).filter(l => l && l.trim() !== ''))];
        
        // Guarda o valor que o cliente já tinha clicado (para não resetar do nada)
        const valorAtual = mainFilter.value;

        // Monta o HTML das opções
        let optionsHTML = '<option value="">📦 Todos os Envios</option>';
        lotesUnicos.sort().forEach(lote => {
            optionsHTML += `<option value="${lote}">✈️ ${lote}</option>`;
        });

        // Injeta na tela
        mainFilter.innerHTML = optionsHTML;

        // Se o cliente já tinha escolhido um, mantém ele selecionado
        if (lotesUnicos.includes(valorAtual) || valorAtual === '') {
            mainFilter.value = valorAtual;
        }

    } catch (erro) {
        console.error("Erro ao preencher o seletor mestre do cliente:", erro);
    }
}
// ==============================================================
// SAUDAÇÃO INTELIGENTE DO CLIENTE 🧠☀️🌙
// ==============================================================
function updateSmartGreeting() {
    const greetingElement = document.getElementById('smart-greeting');
    
    // Só funciona se o título existir na tela e o cliente estiver logado
    if (!greetingElement || !currentUser || currentUser.role !== 'client') return;

    const hora = new Date().getHours();
    let cumprimento = '';
    let emoji = '';

    // Lê o relógio
    if (hora >= 5 && hora < 12) {
        cumprimento = 'Bom dia';
        emoji = '☀️';
    } else if (hora >= 12 && hora < 18) {
        cumprimento = 'Boa tarde';
        emoji = '🌤️';
    } else {
        cumprimento = 'Boa noite';
        emoji = '🌙';
    }

    // Pega só o primeiro nome para ficar mais íntimo
    const primeiroNome = currentUser.name.split(' ')[0];

    // Frases aleatórias para não ficar repetitivo
    const frases = [
        "Pronto para acompanhar seus envios?",
        "Tudo organizado por aqui hoje.",
        "Como podemos ajudar com suas encomendas?",
        "Seu painel logístico está atualizado."
    ];
    const fraseAleatoria = frases[Math.floor(Math.random() * frases.length)];

    // Injeta na tela
    greetingElement.innerHTML = `${emoji} ${cumprimento}, <strong style="color: #00b1ea;">${primeiroNome}</strong>!<br><span style="font-size: 14px; font-weight: normal; color: #666;">${fraseAleatoria}</span>`;
}
// ==========================================================
// 📄 GERAR PDF DA LISTA DE AGENDAMENTOS
// ==========================================================
function baixarPDFAgendamentos() {
    // Puxa a biblioteca do jsPDF que já está no seu HTML
    const { jsPDF } = window.jspdf;
    
    // Cria o documento 'landscape' (deitado) para caberem todas as colunas perfeitamente
    const doc = new jsPDF('landscape'); 

    // Título e Cabeçalho do PDF
    doc.setFontSize(18);
    doc.setTextColor(10, 25, 49); // Azul marinho da Mané Cargo
    doc.text("Relatório de Agendamentos - Mané Cargo", 14, 15);
    
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text("Gerado em: " + new Date().toLocaleString('pt-BR'), 14, 22);

    // Caça a tabela pelo ID do corpo (tbody)
    const tbody = document.getElementById("admin-schedule-list");
    
    if (!tbody) {
        alert("Tabela de agendamentos não encontrada na tela!");
        return;
    }

    // Pega a tabela inteira para levar o cabeçalho (Data, Horário, Cliente...) junto
    const tabelaCompleta = tbody.closest('table'); 

    // Monta a tabela no PDF
    doc.autoTable({
        html: tabelaCompleta,
        startY: 28,
        theme: 'grid',
        styles: { fontSize: 10, cellPadding: 3 },
        headStyles: { fillColor: [10, 25, 49], textColor: [255, 255, 255] }, // Cabeçalho Azul
        alternateRowStyles: { fillColor: [244, 247, 246] } // Linhas com cores alternadas
    });

    // Baixa o arquivo direto para o admin
    doc.save("Agendamentos_Mané Cargo.pdf");
}
// ==========================================
// LOGIN OFICIAL COM O GOOGLE
// ==========================================
function loginComGoogle() {
    // Como o cliente agora pode digitar o Gmail dele na barra de cima, 
    // ele já consegue logar usando o email.
    // Para o botão fazer o login "automático" (abrir aquela janelinha do Google),
    // você precisará criar um projeto gratuito no "Google Cloud Console" para gerar um "Client ID".
    alert("🚀 O acesso por e-mail já está liberado! Digite seu Gmail no campo acima e sua senha.\n\n(Aviso ao Admin: Para ativar a janela de clique automático do Google, é necessário conectar a API de Autenticação do Google Cloud).");
}
// ==========================================
// FUNÇÕES DE COMUNICADO EM MASSA (ADMIN)
// ==========================================

function openBroadcastModal() {
    document.getElementById('broadcast-modal').classList.remove('hidden');
}

async function sendBroadcast() {
    const subject = document.getElementById('broadcast-subject').value;
    const message = document.getElementById('broadcast-message').value;
    
    // NOVO: Verifica se o botão do WhatsApp está marcado
    const checkboxZap = document.getElementById('check-send-zap');
    const sendZap = checkboxZap ? checkboxZap.checked : false;

    if (!subject || !message) return alert("❌ Preencha o assunto e a mensagem.");

    if (!confirm("⚠️ Tem a certeza? Isso enviará mensagens para TODOS os clientes.")) return;

    const btn = document.querySelector('#broadcast-modal .btn-primary');
    const oldText = btn.innerText;
    btn.innerText = "Enviando...";
    btn.disabled = true;

    try {
        const res = await fetch('/api/admin/broadcast-zap', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subject, message, sendZap }) 
        });
        
        const data = await res.json();

        if (data.success) {
            alert("✅ " + data.msg);
            closeModal('broadcast-modal');
            document.getElementById('broadcast-subject').value = '';
            document.getElementById('broadcast-message').value = '';
            if (checkboxZap) checkboxZap.checked = false; // Desmarca a caixinha ao terminar
        } else {
            alert("Erro: " + data.msg);
        }
    } catch (error) {
        console.error(error);
        alert("Erro de conexão.");
    } finally {
        btn.innerText = oldText;
        btn.disabled = false;
    }
}
// =======================================================
// 🛍️ MOTOR DA LOJA VIRTUAL (PAINEL ADMIN)
// =======================================================

window.adminProductsCache = [];

async function adicionarProdutoLoja(e) {
    e.preventDefault();
    const getVal = (id, fallback) => {
        const el = document.getElementById(id);
        return el ? el.value : fallback;
    };
    const formData = new FormData();
    formData.append('name', getVal('prod-name', ''));
    formData.append('category', getVal('prod-category', ''));
    formData.append('price_brl', getVal('prod-price', '0'));
    formData.append('old_price_brl', getVal('prod-old-price', 0) || 0);
    formData.append('weight_kg', getVal('prod-weight', 0.5) || 0.5);
    formData.append('stock', getVal('prod-stock', '0'));
    formData.append('description', getVal('prod-desc', ''));

    const imgInput = document.getElementById('prod-image');
    const imageFile = (imgInput && imgInput.files) ? imgInput.files[0] : null;
    if (imageFile) formData.append('image', imageFile);

    const btn = e.target ? e.target.querySelector('button[type="submit"]') : null;
    const oldText = btn ? btn.innerHTML : '';
    if (btn) {
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Salvando na vitrine...';
        btn.disabled = true;
    }

    try {
        const res = await fetch('/api/admin/store/products', { method: 'POST', body: formData });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (res.ok && json.success) {
            alert('✅ Produto cadastrado com sucesso e já está disponível na loja!');
            if (e.target && typeof e.target.reset === 'function') e.target.reset();
            carregarProdutosAdmin();
        } else {
            alert('Erro: ' + (json.msg || ('HTTP ' + res.status)));
        }
    } catch (err) {
        console.error('Erro ao salvar produto:', err);
        alert('Erro de conexão ao salvar produto.');
    } finally {
        if (btn) {
            btn.innerHTML = oldText;
            btn.disabled = false;
        }
    }
}

async function popularCatalogoDemo() {
    try {
        const res = await fetch('/api/admin/store/seed-demo', { method: 'POST' });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.success === false) {
            return alert(json.msg || ('Erro ' + res.status + ' ao popular catálogo.'));
        }
        alert(json.msg || 'Catálogo atualizado!');
        carregarProdutosAdmin();
    } catch (err) {
        console.error('Erro ao popular catálogo:', err);
        alert('Erro de conexão ao popular catálogo.');
    }
}

async function carregarProdutosAdmin() {
    const grid = document.getElementById('admin-products-grid');
    if (!grid) return;
    grid.innerHTML = '<p style="grid-column:1/-1;text-align:center;">Carregando produtos <i class="fas fa-spinner fa-spin"></i></p>';

    try {
        const res = await fetch('/api/admin/store/products');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            const msg = res.status === 401 ? 'Sessão expirada. Faça login novamente.'
                : res.status === 403 ? 'Acesso restrito ao administrador.'
                : res.status === 429 ? 'Muitos acessos simultâneos. Aguarde alguns segundos.'
                : 'Erro ' + Number(res.status) + ' ao carregar produtos.';
            grid.innerHTML = '<p style="grid-column:1/-1; text-align:center; padding:20px; color:#b91c1c;">' + msg + '</p>';
            return;
        }
        const json = await res.json();
        window.adminProductsCache = (json && Array.isArray(json.products)) ? json.products : [];

        if (!json.success || !window.adminProductsCache.length) {
            grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:30px;background:#fff;border-radius:14px;">
                <p style="color:#64748b;margin-bottom:14px;">A vitrine ainda está vazia.</p>
                <button onclick="popularCatalogoDemo()" style="background:#0284C7;color:#fff;border:none;padding:12px 20px;border-radius:10px;font-weight:800;cursor:pointer;">
                    <i class="fas fa-wand-magic-sparkles"></i> Popular 6 Produtos Prontos para Teste
                </button>
            </div>`;
            return;
        }

        const escProd = (v) => (typeof mcEscHtml === 'function')
            ? mcEscHtml(v)
            : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const safeImg = (u) => {
            const s = String(u || '').trim();
            if (/^(\/|https?:\/\/)/i.test(s)) return s;
            return '/logo.png';
        };

        grid.innerHTML = window.adminProductsCache.map(p => {
            if (!p) return '';
            const pid = Number(p.id) || 0;
            const foto = safeImg(p.image_url);
            const ativo = Number(p.active) === 1;
            const peso = Number(p.weight_kg || 0.5);
            const preco = Number(p.price_brl);
            const pesoStr = Number.isFinite(peso) ? peso.toFixed(2) : '0.50';
            const precoStr = Number.isFinite(preco) ? preco.toFixed(2) : '0.00';
            return '<div style="background:#fff; border:1px solid #e1e8ed; border-radius:12px; overflow:hidden; box-shadow:0 4px 8px rgba(0,0,0,0.05); display:flex; flex-direction:column; opacity:' + (ativo ? '1' : '0.65') + ';">'
                + '<div style="position:relative;">'
                + '<img src="' + escProd(foto) + '" alt="' + escProd(p.name || 'Produto') + '" style="width:100%; height:150px; object-fit:cover; border-bottom:2px solid #0284C7;" onerror="this.onerror=null;this.src=\'/logo.png\'">'
                + '<span style="position:absolute; top:8px; left:8px; background:' + (ativo ? '#16a34a' : '#64748b') + '; color:#fff; font-size:10px; font-weight:800; padding:3px 8px; border-radius:999px;">' + (ativo ? 'ATIVO' : 'PAUSADO') + '</span>'
                + '</div>'
                + '<div style="padding:12px; flex-grow:1; display:flex; flex-direction:column;">'
                + '<span style="font-size:10px; color:#0284C7; font-weight:900; text-transform:uppercase;">' + escProd(p.category || '-') + ' • ' + pesoStr + 'kg</span>'
                + '<h4 style="margin:6px 0; color:#0b4da2; font-size:14px; line-height:1.3;">' + escProd(p.name || 'Sem nome') + '</h4>'
                + '<p style="font-size:16px; font-weight:900; color:#0f172a; margin:4px 0;">R$ ' + precoStr + '</p>'
                + '<p style="font-size:12px; color:#64748b; margin-bottom:12px;"><i class="fas fa-box"></i> Estoque: <b>' + escProd(p.stock != null ? p.stock : 0) + '</b> un.</p>'
                + '<div style="margin-top:auto; display:grid; grid-template-columns:1fr 1fr; gap:6px;">'
                + '<button type="button" onclick="abrirModalEditarProduto(' + pid + ')" style="background:#0284C7; color:#fff; border:none; padding:8px; border-radius:6px; cursor:pointer; font-weight:bold; font-size:12px;"><i class="fas fa-edit"></i> Editar</button>'
                + '<button type="button" onclick="deletarProdutoLoja(' + pid + ')" style="background:#dc3545; color:#fff; border:none; padding:8px; border-radius:6px; cursor:pointer; font-weight:bold; font-size:12px;"><i class="fas fa-trash"></i> Excluir</button>'
                + '</div></div></div>';
        }).join('');
    } catch (err) {
        console.error('Erro ao carregar produtos:', err);
        grid.innerHTML = '<p style="grid-column:1/-1; text-align:center; padding:20px; color:#b91c1c;">Erro de conexão ao carregar produtos.</p>';
    }
}

function abrirModalEditarProduto(id) {
    const p = (window.adminProductsCache || []).find(item => item.id === id);
    if (!p) return;
    document.getElementById('edit-prod-id').value = p.id;
    document.getElementById('edit-prod-id-label').textContent = p.id;
    document.getElementById('edit-prod-name').value = p.name || '';
    document.getElementById('edit-prod-category').value = p.category || '';
    document.getElementById('edit-prod-badge').value = p.badge || '';
    document.getElementById('edit-prod-price').value = p.price_brl || 0;
    document.getElementById('edit-prod-old-price').value = p.old_price_brl || 0;
    document.getElementById('edit-prod-stock').value = p.stock || 0;
    document.getElementById('edit-prod-weight').value = p.weight_kg || 0.5;
    document.getElementById('edit-prod-active').value = String(p.active ?? 1);
    document.getElementById('edit-prod-desc').value = p.description || '';
    document.getElementById('modal-edit-store-product').style.display = 'flex';
}

async function salvarEdicaoProduto(e) {
    e.preventDefault();
    const id = document.getElementById('edit-prod-id').value;
    const fd = new FormData();
    fd.append('name', document.getElementById('edit-prod-name').value);
    fd.append('category', document.getElementById('edit-prod-category').value);
    fd.append('badge', document.getElementById('edit-prod-badge').value);
    fd.append('price_brl', document.getElementById('edit-prod-price').value);
    fd.append('old_price_brl', document.getElementById('edit-prod-old-price').value || 0);
    fd.append('stock', document.getElementById('edit-prod-stock').value);
    fd.append('weight_kg', document.getElementById('edit-prod-weight').value);
    fd.append('active', document.getElementById('edit-prod-active').value);
    fd.append('description', document.getElementById('edit-prod-desc').value);
    const img = document.getElementById('edit-prod-image').files[0];
    if (img) fd.append('image', img);

    const res = await fetch(`/api/admin/store/products/${id}`, { method: 'PUT', body: fd }).then(r => r.json());
    if (res.success) {
        alert('✅ Produto atualizado com sucesso!');
        document.getElementById('modal-edit-store-product').style.display = 'none';
        carregarProdutosAdmin();
    } else {
        alert(res.msg || 'Erro ao atualizar.');
    }
}

async function deletarProdutoLoja(id) {
    const prodId = Number(id);
    if (!Number.isInteger(prodId) || prodId <= 0) return alert('ID de produto inválido.');
    if (!confirm('Tem certeza que deseja retirar este produto da vitrine?')) return;
    try {
        const res = await fetch('/api/admin/store/products/' + encodeURIComponent(prodId), { method: 'DELETE' });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            carregarProdutosAdmin();
        } else {
            alert(data.msg || ('Erro ' + res.status + ' ao remover produto.'));
        }
    } catch (err) {
        console.error('Erro ao remover produto:', err);
        alert('Erro de conexão ao remover produto.');
    }
}

async function carregarCuponsAdmin() {
    const list = document.getElementById('admin-coupons-list');
    if (!list) return;
    const escCp = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    try {
        const res = await fetch('/api/admin/store/coupons');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            const msg = res.status === 401 ? 'Sessão expirada. Faça login novamente.'
                : res.status === 403 ? 'Acesso restrito ao administrador.'
                : res.status === 429 ? 'Muitas requisições. Aguarde alguns segundos.'
                : 'Erro ' + Number(res.status) + ' ao carregar cupons.';
            list.innerHTML = '<p style="color:#b91c1c; font-size:13px;">' + escCp(msg) + '</p>';
            return;
        }
        const data = await res.json().catch(() => ({}));
        const coupons = (data && Array.isArray(data.coupons)) ? data.coupons : [];
        if (!data.success || !coupons.length) {
            list.innerHTML = '<p style="color:#64748b; font-size:13px;">Nenhum cupom cadastrado ainda.</p>';
            return;
        }
        list.innerHTML = coupons.map(c => {
            if (!c) return '';
            const cid = Number(c.id) || 0;
            const ativo = Boolean(Number(c.active));
            const minVal = Number(c.min_order_brl);
            const minStr = Number.isFinite(minVal) ? minVal.toFixed(2) : '0.00';
            return '<div style="display:flex; justify-content:space-between; align-items:center; padding:12px; border:1px solid #e2e8f0; border-radius:12px; background:#f8fafc; gap:8px; flex-wrap:wrap;">'
                + '<div>'
                + '<strong style="color:#0284C7; font-size:15px;">' + escCp(c.code || '-') + '</strong>'
                + '<span style="background:#dcfce7; color:#16a34a; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:800; margin-left:6px;">' + escCp(c.discount_percent != null ? c.discount_percent : 0) + '% OFF</span>'
                + '<div style="font-size:11px; color:#64748b; margin-top:3px;">Mín: R$ ' + minStr + ' • Usos: ' + escCp(c.used_count != null ? c.used_count : 0) + '/' + escCp(c.max_uses != null ? c.max_uses : 0) + '</div>'
                + '</div>'
                + '<div style="display:flex; gap:6px;">'
                + '<button type="button" onclick="alternarCupomAdmin(' + cid + ')" style="padding:6px 10px; border-radius:8px; border:none; background:' + (ativo ? '#f59e0b' : '#16a34a') + '; color:#fff; font-size:11px; font-weight:700; cursor:pointer;">' + (ativo ? 'Pausar' : 'Ativar') + '</button>'
                + '<button type="button" onclick="excluirCupomAdmin(' + cid + ')" style="padding:6px 10px; border-radius:8px; border:none; background:#ef4444; color:#fff; font-size:11px; font-weight:700; cursor:pointer;"><i class="fas fa-trash"></i></button>'
                + '</div></div>';
        }).join('');
    } catch (err) {
        console.error('Erro ao carregar cupons:', err);
        list.innerHTML = '<p style="color:#b91c1c; font-size:13px;">Erro de conexão ao carregar cupons.</p>';
    }
}

async function criarCupomAdmin(e) {
    e.preventDefault();
    const getVal = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : '';
    };
    const payload = {
        code: getVal('cp-code'),
        discount_percent: getVal('cp-percent'),
        min_order_brl: getVal('cp-min'),
        max_uses: getVal('cp-max')
    };
    try {
        const res = await fetch('/api/admin/store/coupons', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        alert(data.msg || (res.ok ? 'Cupom processado!' : 'Erro ' + res.status + ' ao salvar cupom.'));
        if (res.ok && data.success) {
            if (e.target && typeof e.target.reset === 'function') e.target.reset();
            carregarCuponsAdmin();
        }
    } catch (err) {
        console.error('Erro ao criar cupom:', err);
        alert('Erro de conexão ao criar cupom.');
    }
}

async function alternarCupomAdmin(id) {
    const cid = Number(id);
    if (!Number.isInteger(cid) || cid <= 0) return alert('ID de cupom inválido.');
    try {
        const res = await fetch('/api/admin/store/coupons/toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: cid })
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
            return alert(data.msg || ('Erro ' + res.status + ' ao alternar cupom.'));
        }
        carregarCuponsAdmin();
    } catch (err) {
        console.error('Erro ao alternar cupom:', err);
        alert('Erro de conexão ao alternar cupom.');
    }
}

async function excluirCupomAdmin(id) {
    const cid = Number(id);
    if (!Number.isInteger(cid) || cid <= 0) return alert('ID de cupom inválido.');
    if (!confirm('Excluir este cupom?')) return;
    try {
        const res = await fetch('/api/admin/store/coupons/' + encodeURIComponent(cid), { method: 'DELETE' });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
            return alert(data.msg || ('Erro ' + res.status + ' ao excluir cupom.'));
        }
        carregarCuponsAdmin();
    } catch (err) {
        console.error('Erro ao excluir cupom:', err);
        alert('Erro de conexão ao excluir cupom.');
    }
}

// =======================================================
// 🛠️ FUNÇÕES CORRIGIDAS (FILTROS E GATILHO DE ESCASSEZ)
// =======================================================

// Adiciona a animação de piscar no CSS via JavaScript (Mágica!)
if (!document.getElementById('animacao-escassez')) {
    const style = document.createElement('style');
    style.id = 'animacao-escassez';
    style.innerHTML = `
        @keyframes pulse-fire {
            0% { transform: scale(1); opacity: 1; }
            50% { transform: scale(1.05); opacity: 0.8; box-shadow: 0 0 10px red; }
            100% { transform: scale(1); opacity: 1; }
        }
        .escassez-badge { background: #d32f2f !important; animation: pulse-fire 1s infinite; }
        .esgotado-badge { background: #333 !important; }
    `;
    document.head.appendChild(style);
}

function aplicarFiltrosLoja() {
    const grid = document.getElementById('store-products-grid');
    if (!grid) return;
    
    const inputPesquisa = document.getElementById('search-store');
    const termoBusca = inputPesquisa ? inputPesquisa.value.toLowerCase() : '';
    const moeda = document.getElementById('currency-selector') ? document.getElementById('currency-selector').value : 'BRL';

    let produtosFiltrados = produtosOriginais;

    if (categoriaAtualLoja !== 'Todos') produtosFiltrados = produtosFiltrados.filter(p => p.category === categoriaAtualLoja);
    if (termoBusca !== '') produtosFiltrados = produtosFiltrados.filter(p => p.name.toLowerCase().includes(termoBusca) || (p.description && p.description.toLowerCase().includes(termoBusca)));

    if (produtosFiltrados.length === 0) {
        grid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; color: #666;"><i class="fas fa-search-minus" style="font-size: 50px; margin-bottom: 15px; color: #ccc;"></i><h3 style="color: #0b4da2;">Poxa!</h3><p>Não encontramos nenhum produto.</p></div>`;
        return;
    }

    let html = '';
    produtosFiltrados.forEach(p => {
        let precoFinal = p.price_brl;
        let simbolo = 'R$';
        const cotacoesGlobais = window.COTACAO || { XOF: 1, EUR: 1, USD: 1 };

        if (moeda === 'CFA') { precoFinal = p.price_brl * cotacoesGlobais.XOF; simbolo = 'XOF'; }
        else if (moeda === 'EUR') { precoFinal = p.price_brl * cotacoesGlobais.EUR; simbolo = '€'; }
        else if (moeda === 'USD') { precoFinal = p.price_brl * cotacoesGlobais.USD; simbolo = '$'; }

        // 🔥 GATILHO DE ESCASSEZ E ESTOQUE
        let badgeHtml = `<div class="promo-badge">Oferta</div>`;
        if (p.stock <= 0) {
            badgeHtml = `<div class="promo-badge esgotado-badge">⏳ Esgotado</div>`;
        } else if (p.stock <= 5) {
            badgeHtml = `<div class="promo-badge escassez-badge">🔥 Restam só ${p.stock}!</div>`;
        }

        html += `
            <div class="product-card-premium" onclick="abrirDetalhesProduto(${p.id}, '${simbolo}', ${precoFinal})" style="cursor: pointer;">
                ${badgeHtml}
                <div class="fav-btn" onclick="this.style.color='#d32f2f'; event.stopPropagation();"><i class="fas fa-heart"></i></div>
                <div class="img-container"><img src="${p.image_url || '/logo.png'}" alt="${p.name}"></div>
                <div class="product-details">
                    <span class="product-cat">${p.category}</span>
                    <h3 class="product-title">${p.name}</h3>
                    <div class="product-stars"><i class="fas fa-star"></i><i class="fas fa-star"></i><i class="fas fa-star"></i><i class="fas fa-star"></i><i class="fas fa-star-half-alt"></i></div>
                    <div class="price-row">
                        <span class="price-amount">${simbolo} ${precoFinal.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span>
                        <button class="add-btn-premium" onclick="adicionarAoCarrinho(${p.id}, event); event.stopPropagation();">
                            <i class="fas fa-cart-plus"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    });
    grid.innerHTML = html;
}

// =======================================================
// 🛍️ MOTOR EXTRAORDINÁRIO DA LOJA (MEMÓRIA E VARIAÇÕES)
// =======================================================

// 🧠 SALVA E CARREGA DA MEMÓRIA
function salvarCarrinhoNaMemoria() {
    localStorage.setItem('Mané CargoCarrinho', JSON.stringify(itensNoCarrinho));
}

function carregarCarrinhoDaMemoria() {
    const salvo = localStorage.getItem('Mané CargoCarrinho');
    if (salvo) {
        itensNoCarrinho = JSON.parse(salvo);
        atualizarContadorCarrinho();
        // Se a gaveta estiver aberta, atualiza ela
        if (document.getElementById('side-cart') && document.getElementById('side-cart').style.right === '0px') {
            renderizarCarrinhoLateral();
        }
    }
}
// Carrega o carrinho assim que o site abre
window.addEventListener('DOMContentLoaded', carregarCarrinhoDaMemoria);




function limparCarrinho() {
    itensNoCarrinho = [];
    renderizarCarrinhoLateral();
    atualizarContadorCarrinho();
    // 👇 MÁGICA 3: LIMPA O CELULAR QUANDO A COMPRA ACABA
    salvarCarrinhoNaMemoriaDoCelular(); 
}

function alterarQuantidadeCarrinho(productId, operacao) {
    if (operacao === 'aumentar') {
        const produtoParaAdicionar = itensNoCarrinho.find(item => item.id === productId);
        if (produtoParaAdicionar) itensNoCarrinho.push({ ...produtoParaAdicionar });
    } else if (operacao === 'diminuir') {
        const index = itensNoCarrinho.findIndex(item => item.id === productId);
        if (index > -1) itensNoCarrinho.splice(index, 1);
    }
    
    renderizarCarrinhoLateral();
    if (typeof atualizarContadorCarrinho === 'function') {
        atualizarContadorCarrinho();
    }
    salvarCarrinhoNaMemoria(); // 💾 Atualiza a memória
}
function voltarParaCarrinho() {
    document.getElementById('cart-step-2').style.display = 'none';
    document.getElementById('cart-step-1').style.display = 'flex';
}

// =======================================================
// 📊 MOTOR DE RELATÓRIOS (ADMIN)
// =======================================================

async function carregarEstatisticasLoja() {
    const alertaContainer = document.getElementById('low-stock-list');
    const escSt = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    try {
        const res = await fetch('/api/admin/store/stats');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            if (alertaContainer) alertaContainer.innerHTML = '<p style="color:#b91c1c; font-size:13px;">Erro ' + Number(res.status) + ' ao carregar estatísticas.</p>';
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (data && data.success) {
            const topStock = Array.isArray(data.topStock) ? data.topStock : [];
            const lowStock = Array.isArray(data.lowStock) ? data.lowStock : [];
            if (typeof renderizarGraficoEstoque === 'function') renderizarGraficoEstoque(topStock);
            if (alertaContainer) {
                if (lowStock.length === 0) {
                    alertaContainer.innerHTML = '<p style="color:#16a34a; font-size:13px;">✅ Tudo sob controle! Nenhum produto acabando.</p>';
                } else {
                    alertaContainer.innerHTML = lowStock.map(p => {
                        if (!p) return '';
                        return '<div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid #eee; font-size:13px;">'
                            + '<span><b>' + escSt(p.name || 'Produto') + '</b> (' + escSt(p.category || '-') + ')</span>'
                            + '<span style="color:#d32f2f; font-weight:900;">Restam ' + escSt(p.stock != null ? p.stock : 0) + '</span>'
                            + '</div>';
                    }).join('');
                }
            }
        }
    } catch (err) { console.error('Erro nas estatísticas:', err); }
}

function renderizarGraficoEstoque(produtos) {
    const ctx = document.getElementById('stockChart').getContext('2d');
    
    if (meuGraficoEstoque) meuGraficoEstoque.destroy();

    meuGraficoEstoque = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: produtos.map(p => p.name),
            datasets: [{
                label: 'Unidades em Estoque',
                data: produtos.map(p => p.stock),
                backgroundColor: ['#0b4da2', '#dfaf12', '#009ee3', '#185adb', '#5c7aea'],
                borderRadius: 8
            }]
        },
        options: {
            responsive: true,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true } }
        }
    });
}
// =======================================================
// 🚀 SISTEMA DE PROMOÇÃO RELÂMPAGO
// =======================================================
async function dispararPromoçaoEstoque() {
    try {
        const res = await fetch('/api/admin/store/stats');
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        if (!res.ok) return alert('Erro ' + res.status + ' ao consultar estoque.');
        const data = await res.json().catch(() => ({}));
        const topStock = (data && Array.isArray(data.topStock)) ? data.topStock : [];
        if (data.success && topStock.length > 0 && topStock[0]) {
            const produtoMaisEstoque = topStock[0];
            const nome = produtoMaisEstoque.name || 'Produto';
            const msgSugestao = '🔥 *PROMOÇÃO RELÂMPAGO MANÉ CARGO* 🔥\n\nAproveite agora: *' + nome + '* em estoque! 📦\n\nGaranta o seu antes que acabe direto no nosso painel.\n🔗 https://manecargo.onrender.com';
            const subj = document.getElementById('broadcast-subject');
            const msgEl = document.getElementById('broadcast-message');
            if (subj) subj.value = 'Promoção: ' + nome;
            if (msgEl) msgEl.value = msgSugestao;
            if (typeof openModal === 'function') openModal('broadcast-modal');
            alert('Ayla selecionou: ' + nome + ' (' + (produtoMaisEstoque.stock != null ? produtoMaisEstoque.stock : 0) + ' unidades).');
        } else {
            alert('Nenhum produto com estoque disponível encontrado.');
        }
    } catch (err) { console.error('Erro ao preparar promoção:', err); alert('Erro ao preparar promoção.'); }
}

// 2. Fica "escutando" o cliente digitar na barra de pesquisa em tempo real
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('search-store');
    if (searchInput) {
        searchInput.addEventListener('input', aplicarFiltrosLoja);
    }
});

// =======================================================
// 🛍️ MOTOR DA VITRINE DO CLIENTE (BUSCA, FILTRO E VISUAL)
// =======================================================

async function carregarLojaCliente() {
    const grid = document.getElementById('store-products-grid');
    if (!grid) return;

    grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;">
            <i class="fas fa-circle-notch fa-spin" style="font-size: 50px; color: #dfaf12; margin-bottom: 20px;"></i>
            <h3 style="color: #0b4da2; margin-bottom: 5px;">Aguarde um momento...</h3>
            <p style="color: #666; font-size: 14px;">Ayla está organizando as vitrines para você!</p>
        </div>
    `;

    try {
        const response = await fetch('/api/store/products');
        const data = await response.json();

        if (data.success) {
            produtosOriginais = data.products;
            // Quando os produtos chegam, chama a função para desenhar todos na tela
            filtrarLoja('Todos'); 
        } else {
            grid.innerHTML = '<p style="text-align:center; color: red;">Erro ao carregar a vitrine.</p>';
        }
    } catch (error) {
        grid.innerHTML = '<p style="text-align:center; color: #666;">Verifique sua conexão com a internet.</p>';
    }
}

// Fica "escutando" quando o cliente digita na barra de pesquisa
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('search-store');
    if (searchInput) {
        searchInput.addEventListener('input', aplicarFiltrosLoja);
    }
});

// =======================================================
// 🛒 MOTOR DA VITRINE: FILTRAR, BUSCAR E DESENHAR
// =======================================================

function alterarMoedaLoja() {
    aplicarFiltrosLoja(); // Re-desenha com a moeda nova e com o filtro que já estava ativado
}

function filtrarLoja(categoria, elementoClicado) {
    categoriaAtualLoja = categoria;

    // Atualiza a cor das bolinhas de categoria lá no topo (Aba Laranja)
    if (elementoClicado) {
        document.querySelectorAll('.cat-item').forEach(el => el.classList.remove('active'));
        elementoClicado.closest('.cat-item').classList.add('active');
    }

    aplicarFiltrosLoja();
}

function aplicarFiltrosLoja() {
    const grid = document.getElementById('store-products-grid');
    if (!grid) return;

    const termoBusca = document.getElementById('search-store') ? document.getElementById('search-store').value.toLowerCase() : '';
    
    // Filtra os produtos originais
    let produtosFiltrados = produtosOriginais.filter(p => {
        // 1. Filtro de Categoria (ignora se for 'Todos')
        let bateCategoria = (categoriaAtualLoja === 'Todos' || p.category === categoriaAtualLoja);
        
        // 2. Filtro de Busca (Texto)
        let bateBusca = p.name.toLowerCase().includes(termoBusca) || p.description.toLowerCase().includes(termoBusca);
        
        return bateCategoria && bateBusca;
    });

    renderizarProdutos(produtosFiltrados);
}

// A Função Master que desenha os cartões de produtos!
function renderizarProdutos(listaDeProdutos) {
    const grid = document.getElementById('store-products-grid');
    if (!grid) return;

    if (listaDeProdutos.length === 0) {
        grid.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px;">
                <i class="fas fa-box-open" style="font-size: 50px; color: #ccc; margin-bottom: 15px;"></i>
                <h3 style="color: #666;">Nenhum produto encontrado.</h3>
                <p style="color: #999; font-size: 13px;">Tente buscar por outro termo ou categoria.</p>
            </div>
        `;
        return;
    }
    
    const moedaElement = document.getElementById('currency-selector');
    const moeda = moedaElement ? moedaElement.value : 'BRL';
    let html = '';

    listaDeProdutos.forEach(p => {
        let precoFinal = p.price_brl;
        let simbolo = 'R$';

        // Lógica da cotação
        const cotacoes = window.COTACAO || { XOF: 120, EUR: 0.18, USD: 0.20 };
        if (moeda === 'CFA') { precoFinal = p.price_brl * cotacoes.XOF; simbolo = 'XOF'; }
        else if (moeda === 'EUR') { precoFinal = p.price_brl * cotacoes.EUR; simbolo = '€'; }
        else if (moeda === 'USD') { precoFinal = p.price_brl * cotacoes.USD; simbolo = '$'; }

        // Favoritos do localStorage
        let favs = JSON.parse(localStorage.getItem('loja_favoritos')) || [];
        let isFav = favs.includes(p.id);
        let corCoracao = isFav ? '#ee4d2d' : '#ccc';

        html += `
        <div class="product-card-premium" style="position: relative; cursor: pointer; display: flex; flex-direction: column;" onclick="abrirDetalhesProduto(${p.id}, '${simbolo}', ${precoFinal})">
            <div class="promo-badge">Oferta</div>
            
            <div id="fav-${p.id}" class="fav-btn" onclick="toggleFavorito(${p.id}); event.stopPropagation();" style="color: ${corCoracao}; position: absolute; top: 10px; right: 10px; z-index: 2; background: white; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; box-shadow: 0 2px 5px rgba(0,0,0,0.1);">
                <i class="fas fa-heart"></i>
            </div>
            
            <div class="img-container" style="border-radius: 12px 12px 0 0; overflow: hidden;">
                <img src="${p.image_url || '/logo.png'}" alt="${p.name}" style="width: 100%; height: 160px; object-fit: cover;">
            </div>

            <div class="product-details" style="padding: 12px; display: flex; flex-direction: column; flex-grow: 1; background: white; border-radius: 0 0 12px 12px; border: 1px solid #eee; border-top: none;">
                <span class="product-cat" style="font-size: 10px; font-weight: bold; color: #ee4d2d; text-transform: uppercase;">${p.category}</span>
                <h3 class="product-title" style="margin: 5px 0; font-size: 14px; color: #333; height: 36px; overflow: hidden;">${p.name}</h3>
                
                <div class="product-stars" style="margin-bottom: 10px;">
                    <i class="fas fa-star" style="color: #f59e0b; font-size: 10px;"></i>
                    <i class="fas fa-star" style="color: #f59e0b; font-size: 10px;"></i>
                    <i class="fas fa-star" style="color: #f59e0b; font-size: 10px;"></i>
                    <i class="fas fa-star" style="color: #f59e0b; font-size: 10px;"></i>
                    <i class="fas fa-star-half-alt" style="color: #f59e0b; font-size: 10px;"></i>
                    <span style="font-size: 10px; color: #94a3b8;">(99+)</span>
                </div>

                <div style="margin-top: auto;">
                    <div class="price-row" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <span class="price-amount" style="color: #ee4d2d; font-weight: 900; font-size: 16px;">${simbolo} ${precoFinal.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span>
                    </div>
                    
                    <div style="display: flex; gap: 6px; width: 100%;">
                        <button class="add-btn-premium" onclick="adicionarAoCarrinho(${p.id}, event); event.stopPropagation();" style="flex: 1; border: none; background: #ee4d2d; color: white; border-radius: 8px; font-size: 13px; font-weight: bold; padding: 10px 0; display: flex; justify-content: center; align-items: center; gap: 5px; cursor: pointer;">
                            <i class="fas fa-cart-plus"></i>
                        </button>
                        
                        <button onclick="enviarDuvidaWhatsApp('${p.name.replace(/'/g, "\\'")}'); event.stopPropagation();" style="background: #25d366; color: white; border: none; width: 42px; border-radius: 8px; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 10px rgba(37, 211, 102, 0.3);">
                            <i class="fab fa-whatsapp" style="font-size: 18px;"></i>
                        </button>
                    </div>
                </div>
            </div>
        </div>
        `;
    });
    
    grid.innerHTML = html;
}

// =======================================================
// 📱 MOTOR DE CÓPIA UNIVERSAL (À PROVA DE IPHONE/SAFARI)
// =======================================================
function copiarTextoUniversal(texto, mensagemSucesso) {
    // 1. Tenta usar o método moderno primeiro
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(texto).then(() => {
            alert(mensagemSucesso);
        }).catch(() => copiarComTextareaInvisivel(texto, mensagemSucesso));
    } else {
        // 2. Se for iPhone chato ou navegador antigo, usa a técnica invisível
        copiarComTextareaInvisivel(texto, mensagemSucesso);
    }
}

function copiarComTextareaInvisivel(texto, mensagemSucesso) {
    const textArea = document.createElement("textarea");
    textArea.value = texto;
    
    // Esconde o campo para o cliente não ver
    textArea.style.top = "0";
    textArea.style.left = "0";
    textArea.style.position = "fixed";
    textArea.style.opacity = "0";
    
    // Truques específicos para destravar o bloqueio do iPhone
    textArea.contentEditable = true;
    textArea.readOnly = false;
    
    document.body.appendChild(textArea);
    
    // Seleção especial para iOS (Apple)
    if (navigator.userAgent.match(/ipad|iphone|mac/i)) {
        const range = document.createRange();
        range.selectNodeContents(textArea);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        textArea.setSelectionRange(0, 999999);
    } else {
        textArea.select();
    }

    try {
        const copiou = document.execCommand('copy');
        if (copiou) {
            alert(mensagemSucesso);
        } else {
            alert("⚠️ Selecione a chave e copie manualmente.");
        }
    } catch (err) {
        alert("⚠️ Selecione a chave e copie manualmente.");
    }

    document.body.removeChild(textArea);
}
// Funções de Controle do Modal
function openThemeModal() { document.getElementById('modal-theme').style.display = 'block'; }
function closeThemeModal() { document.getElementById('modal-theme').style.display = 'none'; }

// Aplica cor baseada no Slider (Matiz/Arco-íris)
function updateThemeBySlider(hue) {
    const color = `hsl(${hue}, 30%, 95%)`; // Gera um tom suave baseado no slider
    setThemeColor(color);
}

// Função Principal que muda a cor e SALVA na memória
function setThemeColor(color) {
    // Muda a variável principal do CSS do seu site
    document.documentElement.style.setProperty('--light', color);
    document.body.style.backgroundColor = color;
    
    // Salva a escolha do cliente para a próxima vez
    localStorage.setItem('user-theme-pref', color);
}

// Carregar a preferência do cliente assim que o site abrir
window.addEventListener('DOMContentLoaded', () => {
    const savedColor = localStorage.getItem('user-theme-pref');
    if (savedColor) {
        setThemeColor(savedColor);
    }
});
// ==========================================
// MODO HISTÓRICO PARA O CLIENTE
// ==========================================


window.alternarHistorico = function() {
    window.verHistoricoCompleto = !window.verHistoricoCompleto; // Liga e desliga
    
    const btn = document.getElementById('btnToggleHistory');
    if (window.verHistoricoCompleto) {
        btn.innerHTML = '<i class="fas fa-eye-slash"></i> Ocultar Histórico';
        btn.style.background = '#0b4da2';
    } else {
        btn.innerHTML = '<i class="fas fa-history"></i> Mostrar Histórico (Entregues)';
        btn.style.background = '#6c757d';
    }
    
    // 👇 ATUALIZA TUDO NA TELA QUANDO APERTAR O BOTÃO 👇
    if (typeof loadClientInvoices === 'function') loadClientInvoices();
    if (typeof loadOrders === 'function') loadOrders(); // Ou a função que carrega as Boxes
    if (typeof loadClientVideos === 'function') loadClientVideos();
    if (typeof loadReceipts === 'function') loadReceipts();
}
// =======================================================
// 👑 GESTÃO DE PEDIDOS DA LOJA (COM DASHBOARD E FILTROS)
// =======================================================
let pedidoAtualAdmin = null; 
window.todosPedidosAdmin = []; // Memória global dos pedidos
window.filtroStatusAdmin = 'Todos'; // Filtro atual selecionado

async function carregarPedidosLojaAdmin() {
    const grid = document.getElementById('admin-orders-grid');
    if (!grid) return;

    grid.innerHTML = '<div style="text-align:center; padding:40px; grid-column:1/-1;"><i class="fas fa-spinner fa-spin fa-2x" style="color:#dfaf12;"></i><p>Sincronizando Centro de Comando...</p></div>';

    try {
        const res = await fetch('/api/admin/store/orders');
        if (res.status === 401 || res.status === 403 || res.status === 429 || !res.ok) {
            const msg = res.status === 401 ? 'Sessão expirada. Faça login novamente.'
                : res.status === 403 ? 'Acesso restrito à equipe.'
                : res.status === 429 ? 'Muitas requisições. Aguarde alguns segundos.'
                : 'Erro ' + Number(res.status) + ' ao carregar pedidos.';
            grid.innerHTML = '<p style="color:#b91c1c; text-align:center; grid-column:1/-1; padding:24px;">' + msg + '</p>';
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (data && data.success) {
            window.todosPedidosAdmin = Array.isArray(data.orders) ? data.orders : [];
            if (typeof atualizarDashboardFinanceiro === 'function') atualizarDashboardFinanceiro();
            if (typeof filtrarPedidosAdminPainel === 'function') filtrarPedidosAdminPainel();
        } else {
            grid.innerHTML = '<p style="color:#b91c1c; text-align:center; grid-column:1/-1; padding:24px;">Não foi possível carregar os pedidos.</p>';
        }
    } catch (err) {
        console.error('Erro ao carregar pedidos da loja:', err);
        grid.innerHTML = '<p style="color:#b91c1c; text-align:center; grid-column:1/-1; padding:24px;">Erro de conexão com o banco de dados.</p>';
    }
}

// 💰 Calcula o Dinheiro e os Status (BLINDADA)
function atualizarDashboardFinanceiro() {
    let faturamento = 0;
    let qtdPagos = 0;
    let qtdPendentes = 0;

    // 🛡️ BLINDAGEM: Se a memória estiver vazia, cria uma lista vazia para não dar erro
    const pedidos = window.todosPedidosAdmin || [];

    pedidos.forEach(order => {
        const status = (order.status || '').toLowerCase();
        // Soma Faturamento (Apenas se o status não for "Pendente" ou "Cancelado")
        if (status !== 'pending' && status !== 'aguardando pagamento' && status !== 'cancelado') {
            faturamento += parseFloat(order.total_brl) || 0;
        }

        if (status === 'pago' || status.includes('preparando')) qtdPagos++;
        if (status === 'pending' || status === 'aguardando pagamento') qtdPendentes++;
    });

    if(document.getElementById('dash-faturamento')) {
        document.getElementById('dash-faturamento').innerText = `R$ ${faturamento.toLocaleString('pt-BR', {minimumFractionDigits: 2})}`;
        document.getElementById('dash-pagos').innerText = qtdPagos;
        document.getElementById('dash-pendentes').innerText = qtdPendentes;
    }
}

// 🎨 Função para trocar a cor do botão clicado
function mudarFiltroAdmin(status, botao) {
    window.filtroStatusAdmin = status;
    
    // Tira a cor de todos os botões
    document.querySelectorAll('.btn-filtro-admin').forEach(btn => {
        btn.style.background = '#f1f5f9';
        btn.style.color = '#64748b';
        btn.style.border = '1px solid #e2e8f0';
    });

    // Pinta o botão que foi clicado
    botao.style.background = '#0b4da2';
    botao.style.color = 'white';
    botao.style.border = 'none';

    filtrarPedidosAdminPainel(); // Aplica o filtro na tela
}

// 🔍 A Mágica de Filtrar Instantaneamente (Busca + Status + Data) (BLINDADA)
function abrirModalPedidoLojaPorId(id) {
    const lista = Array.isArray(window.todosPedidosAdmin) ? window.todosPedidosAdmin : [];
    const order = lista.find(o => o && String(o.id) === String(id));
    if (!order) return alert('Pedido não encontrado. Atualize a lista.');
    if (typeof abrirModalPedidoLoja === 'function') abrirModalPedidoLoja(order);
}

function filtrarPedidosAdminPainel() {
    const grid = document.getElementById('admin-orders-grid');
    if (!grid) return;

    const escPed = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const inputBusca = document.getElementById('admin-search-order');
    const termoBusca = inputBusca && inputBusca.value ? String(inputBusca.value).toLowerCase().trim() : '';

    const selectMes = document.getElementById('filtro-mes-loja');
    const mesEscolhido = selectMes ? selectMes.value : 'Todos';

    const selectAno = document.getElementById('filtro-ano-loja');
    const anoEscolhido = selectAno ? selectAno.value : 'Todos';

    let filtrados = Array.isArray(window.todosPedidosAdmin) ? window.todosPedidosAdmin.slice() : [];
    const filtroStatus = window.filtroStatusAdmin ? String(window.filtroStatusAdmin).toLowerCase() : 'todos';

    if (filtroStatus !== 'todos') {
        filtrados = filtrados.filter(order => {
            if (!order) return false;
            let status = String(order.status || '').toLowerCase();
            if (status === 'pending') status = 'aguardando pagamento';
            return status.includes(filtroStatus);
        });
    }

    if (termoBusca !== '') {
        filtrados = filtrados.filter(order => {
            if (!order) return false;
            const idStr = String(order.id || '').toLowerCase();
            const nomeStr = String(order.client_name || '').toLowerCase();
            const phoneStr = String(order.client_phone || '').toLowerCase();
            return idStr.includes(termoBusca) || nomeStr.includes(termoBusca) || phoneStr.includes(termoBusca);
        });
    }

    if (mesEscolhido !== 'Todos' || anoEscolhido !== 'Todos') {
        filtrados = filtrados.filter(order => {
            if (!order || !order.created_at) return false;
            const rawDate = String(order.created_at).trim().replace(' ', 'T');
            const dataPedido = new Date(rawDate);
            if (Number.isNaN(dataPedido.getTime())) return false;
            const mesPedido = String(dataPedido.getMonth() + 1).padStart(2, '0');
            const anoPedido = String(dataPedido.getFullYear());
            if (mesEscolhido !== 'Todos' && mesPedido !== mesEscolhido) return false;
            if (anoEscolhido !== 'Todos' && anoPedido !== anoEscolhido) return false;
            return true;
        });
    }

    if (filtrados.length === 0) {
        grid.innerHTML = '<div style="text-align:center; color:#666; grid-column:1/-1; padding:40px;"><i class="fas fa-search-minus fa-3x" style="margin-bottom:15px; color:#ccc;"></i><p>Nenhum pedido encontrado com este filtro.</p></div>';
        return;
    }

    const html = filtrados.map(order => {
        if (!order) return '';
        let statusColor = '#f39c12';
        let statusTratado = order.status ? String(order.status) : 'Pendente';
        if (statusTratado.toLowerCase() === 'pending') statusTratado = 'Aguardando Pagamento';
        if (statusTratado === 'Pago') statusColor = '#27ae60';
        if (statusTratado === 'Em Separação') statusColor = '#0284c7';
        if (statusTratado === 'Enviado') statusColor = '#2980b9';
        if (statusTratado === 'Entregue') statusColor = '#8e44ad';
        if (statusTratado === 'Cancelado') statusColor = '#ef4444';

        const valorNum = parseFloat(order.total_brl);
        const valorSeguro = Number.isFinite(valorNum) ? valorNum : 0;
        const dt = order.created_at ? new Date(String(order.created_at).trim().replace(' ', 'T')) : null;
        const dataFmt = (dt && !Number.isNaN(dt.getTime())) ? dt.toLocaleDateString('pt-BR') : 'Sem data';
        const qtdItens = Array.isArray(order.items) ? order.items.length : 0;
        const orderIdEsc = escPed(order.id != null ? order.id : '');

        return '<div data-order-id="' + orderIdEsc + '" onclick="abrirModalPedidoLojaPorId(this.dataset.orderId)" style="background:white; border-radius:12px; padding:12px; box-shadow:0 4px 10px rgba(0,0,0,0.05); border-top:4px solid ' + statusColor + '; cursor:pointer; display:flex; flex-direction:column; justify-content:space-between; height:100%; transition:0.3s;" onmouseover="this.style.transform=\'translateY(-3px)\'" onmouseout="this.style.transform=\'translateY(0)\'">'
            + '<div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">'
            + '<h3 style="margin:0; color:#0b4da2; font-size:14px; font-weight:900;">#' + orderIdEsc + '</h3>'
            + '<span style="background:' + statusColor + '22; color:' + statusColor + '; padding:3px 6px; border-radius:6px; font-size:9px; font-weight:900; text-transform:uppercase;">' + escPed(statusTratado) + '</span>'
            + '</div>'
            + '<div style="flex-grow:1;">'
            + '<p style="margin:0 0 4px 0; font-size:12px; color:#1e293b; font-weight:bold; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"><i class="fas fa-user" style="color:#dfaf12; width:14px;"></i> ' + escPed(order.client_name || 'Anônimo') + '</p>'
            + '<p style="margin:0; font-size:10px; color:#64748b;"><i class="fas fa-clock" style="width:14px;"></i> ' + escPed(dataFmt) + '</p>'
            + '</div>'
            + '<div style="margin-top:10px; padding-top:10px; border-top:1px dashed #e2e8f0; display:flex; justify-content:space-between; align-items:center;">'
            + '<span style="font-size:10px; color:#64748b; font-weight:bold; background:#f1f5f9; padding:3px 6px; border-radius:4px;">' + qtdItens + ' it.</span>'
            + '<span style="font-size:13px; font-weight:900; color:#d32f2f;">R$ ' + valorSeguro.toFixed(2) + '</span>'
            + '</div></div>';
    }).join('');

    grid.innerHTML = html;
}

// =======================================================
// ADMIN: GESTAO DE PEDIDOS
// =======================================================

function abrirModalPedidoLoja(order) {
    if (!order || typeof order !== 'object') return;
    window.pedidoAtualAdmin = order;

    const escAdm = (v) => (typeof mcEscHtml === 'function')
        ? mcEscHtml(v)
        : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const safeImgAdm = (url) => {
        const rawUrl = String(url || '').trim();
        if (!rawUrl) return '/logo.png';
        if (/^(https?:\/\/|\/|data:image\/)/i.test(rawUrl)) return escAdm(rawUrl);
        return '/logo.png';
    };

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setTxt('modal-order-id', order.id != null ? String(order.id) : '-');
    setTxt('modal-order-client', order.client_name || 'Desconhecido');
    setTxt('modal-order-phone', order.client_phone || 'Não informado');
    setTxt('modal-order-address', order.delivery_address || 'Não informado');

    const cur = String(order.currency_chosen || order.currency_used || 'BRL').toUpperCase();
    const simbolo = (cur === 'CFA' || cur === 'XOF') ? 'XOF' : (cur === 'EUR' ? '€' : (cur === 'USD' ? '$' : 'R$'));
    const totalNum = parseFloat(order.total_brl);
    const totalSeguro = Number.isFinite(totalNum) ? totalNum : 0;
    setTxt('modal-order-total', simbolo + ' ' + totalSeguro.toFixed(2));

    const statusEl = document.getElementById('modal-order-status');
    if (statusEl) {
        let statusCorreto = order.status ? String(order.status) : 'Aguardando Pagamento';
        if (statusCorreto.toLowerCase() === 'pending') statusCorreto = 'Aguardando Pagamento';
        statusEl.value = statusCorreto;
    }

    const itemsContainer = document.getElementById('modal-order-items');
    if (itemsContainer) {
        const items = Array.isArray(order.items) ? order.items : [];
        if (items.length > 0) {
            itemsContainer.innerHTML = items.map(item => {
                if (!item) return '';
                const precoNum = parseFloat(item.price_brl);
                const precoItemSeguro = Number.isFinite(precoNum) ? precoNum : 0;
                const qtd = Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : 1;
                return '<div style="display:flex; align-items:center; gap:15px; padding-bottom:15px; border-bottom:1px solid #e2e8f0; margin-bottom:10px;">'
                    + '<img src="' + safeImgAdm(item.image_url) + '" alt="' + escAdm(item.product_name || 'Produto') + '" onerror="this.onerror=null;this.src=\'/logo.png\';" style="width:50px; height:50px; border-radius:10px; object-fit:cover; border:1px solid #e2e8f0;">'
                    + '<div style="flex:1;">'
                    + '<h5 style="margin:0; color:#0f172a; font-size:14px;">' + escAdm(item.product_name || 'Produto') + '</h5>'
                    + '<span style="font-size:12px; color:#64748b; font-weight:bold;">Qtd: ' + escAdm(qtd) + '</span>'
                    + '</div>'
                    + '<span style="font-size:14px; font-weight:900; color:#0f172a;">R$ ' + precoItemSeguro.toFixed(2) + '</span>'
                    + '</div>';
            }).join('');
        } else {
            itemsContainer.innerHTML = '<p style="color:#64748b; font-size:13px;">Nenhum item detalhado.</p>';
        }
    }

    const modal = document.getElementById('modal-store-order-details');
    if (modal) modal.style.display = 'flex';
}

async function salvarStatusPedido(ev) {
    if (!window.pedidoAtualAdmin) return;
    const statusEl = document.getElementById('modal-order-status');
    if (!statusEl) return alert('Campo de status não encontrado.');
    const novoStatus = String(statusEl.value || '').trim();
    if (!novoStatus) return alert('Selecione um status válido.');

    const btnSalvar = (ev && ev.currentTarget)
        ? ev.currentTarget
        : (typeof window !== 'undefined' && window.event ? window.event.currentTarget : null);
    const textoOriginal = btnSalvar ? btnSalvar.innerHTML : '';
    if (btnSalvar) {
        btnSalvar.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Salvando...';
        btnSalvar.disabled = true;
    }

    try {
        const res = await fetch('/api/admin/store/orders/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order_id: Number(window.pedidoAtualAdmin.id), new_status: novoStatus })
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 403) return alert('Acesso restrito ao administrador.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.success) {
            alert(data.msg || '✅ Status atualizado com sucesso!');
            window.pedidoAtualAdmin.status = novoStatus;
            if (typeof carregarPedidosLojaAdmin === 'function') carregarPedidosLojaAdmin();
            const modal = document.getElementById('modal-store-order-details');
            if (modal) modal.style.display = 'none';
        } else {
            alert('Erro ao salvar: ' + (data.msg || ('HTTP ' + res.status)));
        }
    } catch (e) {
        console.error('Erro ao salvar status do pedido:', e);
        alert('Erro de conexão.');
    } finally {
        if (btnSalvar) {
            btnSalvar.innerHTML = textoOriginal;
            btnSalvar.disabled = false;
        }
    }
}

function enviarReciboAylaNoZap() {
    if (!window.pedidoAtualAdmin) return;
    const order = window.pedidoAtualAdmin;
    const tel = String(order.client_phone || '').replace(/\D/g, '');
    if (!tel) return alert('Telefone do cliente não informado neste pedido.');

    const nome = order.client_name || 'Cliente';
    let msg = '✨ Olá ' + nome + '! Aqui é a *Ayla*, da Mané Cargo! 🤖💙\n\n';

    if (order.status === 'Aguardando Pagamento' || order.status === 'pending') {
        msg += 'Recebi o seu pedido *#' + order.id + '* na nossa loja! 🛍️\nEstou aguardando a confirmação do pagamento para pedir pro pessoal separar seu pacote, tá bem?\n\n';
    } else if (order.status === 'Pago') {
        msg += 'Uhuu! 🎉 O pagamento do seu pedido *#' + order.id + '* foi *APROVADO*! ✅\nJá estamos separando tudo com muito carinho. 📦💨\n\n';
    } else if (order.status === 'Enviado') {
        msg += 'Seu pacote está a caminho! ✈️📦\nO pedido *#' + order.id + '* acabou de ser despachado para: _' + (order.delivery_address || 'Endereço informado') + '_\n\n';
    } else if (order.status === 'Entregue') {
        msg += 'Festa! 🎉 O seu pedido *#' + order.id + '* consta como entregue! Esperamos que goste muito! 🥰\n\n';
    }

    msg += '*🧾 RESUMO:*\n';
    if (Array.isArray(order.items)) {
        order.items.forEach(item => {
            if (!item) return;
            msg += '▪️ ' + (Number(item.quantity) || 1) + 'x ' + (item.product_name || 'Produto') + '\n';
        });
    }
    const totalNum = parseFloat(order.total_brl);
    const totalStr = Number.isFinite(totalNum) ? totalNum.toFixed(2) : '0.00';
    msg += '\n*Total Pago:* R$ ' + totalStr + '\n';

    window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
}


// =======================================================
// 🗂️ NAVEGAÇÃO INTERNA DA LOJA ADMIN
// =======================================================
function abrirSubAbaLoja(idAba, botaoClicado) {
    // 1. Esconde todas as sub-abas
    const abas = document.querySelectorAll('.sub-aba-loja');
    abas.forEach(aba => {
        aba.style.display = 'none';
    });

    // 2. Tira a cor de "ativo" de todos os botões
    const botoes = document.querySelectorAll('.sub-aba-btn');
    botoes.forEach(btn => {
        btn.style.background = '#fff';
        btn.style.color = '#0b4da2';
        btn.style.border = '2px solid #eee';
    });

    // 3. Mostra a aba escolhida
    const abaDestino = document.getElementById(idAba);
    if (abaDestino) {
        abaDestino.style.display = 'block';
    }

    // 4. Pinta o botão clicado com as cores VIP
    if (botaoClicado) {
        botaoClicado.style.background = '#0b4da2';
        botaoClicado.style.color = '#dfaf12';
        botaoClicado.style.border = '2px solid #0b4da2';
    }
}
// ==========================================
// 🕹️ CONTROLO DO CARRINHO LATERAL
// ==========================================

function toggleCarrinho() {
    const cart = document.getElementById('side-cart');
    const overlay = document.getElementById('cart-overlay');
    
    if (cart.style.right === '0px') {
        cart.style.right = '-400px';
        overlay.style.display = 'none';
    } else {
        renderizarCarrinhoLateral(); // Atualiza os itens antes de abrir
        cart.style.right = '0px';
        overlay.style.display = 'block';
    }
}


// ==========================================
// 💳 MOTOR DE PAGAMENTO (CHECKOUT LATERAL)
// ==========================================

function finalizarPedidoLoja() {
    if (itensNoCarrinho.length === 0) {
        alert("A sua sacola está vazia!");
        return;
    }
    
    // Esconde o Passo 1 e mostra o Passo 2
    document.getElementById('cart-step-1').style.display = 'none';
    document.getElementById('cart-step-2').style.display = 'flex';
    
    // Copia o valor total para a tela final
    document.getElementById('checkout-side-total').innerText = document.getElementById('cart-side-total').innerText;

    // Se o cliente já tiver telefone guardado, preenche automaticamente
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.phone) {
        document.getElementById('checkout-phone').value = currentUser.phone;
    }
}

// ==========================================
// 🔄 MOTOR DO MINI-CARROSSEL DE PRODUTOS
// ==========================================
let indexCarrossel = 0;

function atualizarMiniCarrossel() {
    if (typeof produtosOriginais === 'undefined' || !produtosOriginais || produtosOriginais.length === 0) return;

    const imgElement = document.getElementById('carousel-dynamic-img');
    const nameElement = document.getElementById('carousel-dynamic-name');
    
    if (!imgElement) return;

    // Sorteia ou segue a sequência
    const produto = produtosOriginais[indexCarrossel];
    
    // Efeito de fade (piscar) ao trocar
    imgElement.style.opacity = '0';
    
    setTimeout(() => {
        imgElement.src = produto.image_url;
        nameElement.innerText = produto.name;
        imgElement.style.opacity = '1';
    }, 500);

    indexCarrossel = (indexCarrossel + 1) % produtosOriginais.length;
}

// Inicia o carrossel e troca a cada 5 segundos
setInterval(atualizarMiniCarrossel, 5000);
// Chama a primeira vez logo ao carregar
setTimeout(atualizarMiniCarrossel, 2000);

// ==========================================
// 🎡 MOTOR DO CARROSSEL DE BANNERS
// ==========================================
let bannerIndex = 0;
const totalBanners = 3; // Temos 3 imagens no HTML

function autoSlideBanners() {
    const track = document.getElementById('banner-track');
    const dots = document.querySelectorAll('.dot');
    
    if(!track) return; // Se não estiver na tela da loja, ignora

    bannerIndex++;
    if (bannerIndex >= totalBanners) {
        bannerIndex = 0; // Volta ao início
    }

    // Move o trilho para a esquerda (0%, -33.33%, -66.66%)
    track.style.transform = `translateX(-${bannerIndex * 33.333}%)`;

    // Atualiza as bolinhas
    dots.forEach((dot, index) => {
        if (index === bannerIndex) {
            dot.style.background = 'white';
            dot.style.boxShadow = '0 1px 3px rgba(0,0,0,0.5)';
        } else {
            dot.style.background = 'rgba(255,255,255,0.5)';
            dot.style.boxShadow = 'none';
        }
    });
}

// Inicia o carrossel a girar a cada 3.5 segundos
setInterval(autoSlideBanners, 3500);
// Fecha o Mini Vídeo
function fecharMiniVideo() {
    document.getElementById('floating-video-container').style.display = 'none';
}

// 🧠 MOTOR DE MARKETING (GATILHOS MENTAIS)
const nomesMarketing = ["Maria", "João", "Fátima", "Carlos", "Amina", "Pedro", "Sana", "Binta"];

function dispararGatilhoMarketing() {
    if (typeof produtosOriginais === 'undefined' || !produtosOriginais || produtosOriginais.length === 0) return;
    
    const produtoSorteado = produtosOriginais[Math.floor(Math.random() * produtosOriginais.length)];
    const nomeSorteado = nomesMarketing[Math.floor(Math.random() * nomesMarketing.length)];
    
    const msgs = [
        `⚡ ${nomeSorteado} acabou de encomendar: ${produtoSorteado.name}!`,
        `🔥 Muitas pessoas estão a ver o ${produtoSorteado.name} agora.`,
        `📦 A Ayla está a embalar o pedido de ${nomeSorteado}!`
    ];
    
    document.getElementById('marketing-toast-text').innerText = msgs[Math.floor(Math.random() * msgs.length)];
    const toast = document.getElementById('marketing-toast');
    
    // Desce a mensagem do topo
    toast.style.transform = 'translateX(-50%) translateY(0)';
    
    // Esconde depois de 4 segundos
    setTimeout(() => {
        toast.style.transform = 'translateX(-50%) translateY(-150px)';
    }, 4000);
}
// Dispara o alerta de marketing a cada 20 segundos
setInterval(dispararGatilhoMarketing, 20000);

// 🔍 ZOOM NA IMAGEM (TELA CHEIA)
function abrirImagemTelaCheia(urlDaImagem) {
    const telaPreta = document.createElement('div');
    telaPreta.style.position = 'fixed';
    telaPreta.style.top = '0'; telaPreta.style.left = '0';
    telaPreta.style.width = '100vw'; telaPreta.style.height = '100vh';
    telaPreta.style.backgroundColor = 'rgba(0,0,0,0.95)';
    telaPreta.style.zIndex = '40000'; // Em cima de tudo
    telaPreta.style.display = 'flex';
    telaPreta.style.justifyContent = 'center'; telaPreta.style.alignItems = 'center';
    telaPreta.style.cursor = 'zoom-out';
    
    telaPreta.onclick = () => telaPreta.remove();
    
    const img = document.createElement('img');
    img.src = urlDaImagem;
    img.style.maxWidth = '95%'; img.style.maxHeight = '95%';
    img.style.objectFit = 'contain'; img.style.borderRadius = '10px';
    
    telaPreta.appendChild(img);
    document.body.appendChild(telaPreta);
}
let notificacoes = [];
function adicionarNotificacao(titulo, msg) {
    const agora = new Date().toLocaleTimeString();
    notificacoes.unshift({ titulo, msg, hora: agora });
    atualizarInterfaceNotif();
}

function atualizarInterfaceNotif() {
    const list = document.getElementById('notif-list');
    const count = document.getElementById('notif-count');
    
    if (notificacoes.length > 0) {
        count.innerText = notificacoes.length;
        count.style.display = 'block';
        list.innerHTML = notificacoes.map(n => `
            <div style="padding: 10px; border-bottom: 1px solid #f9f9f9; background: #fff8e1; margin-bottom: 5px; border-radius: 8px;">
                <strong style="display:block; color: #0b4da2;">${n.titulo}</strong>
                ${n.msg} <br> <small style="color: #999;">${n.hora}</small>
            </div>
        `).join('');
    }
}

function toggleNotificacoes() {
    const panel = document.getElementById('notif-panel');
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function limparNotificacoes() {
    notificacoes = [];
    document.getElementById('notif-list').innerHTML = '<p style="text-align: center; color: #999; padding: 20px;">Nenhuma notificação nova.</p>';
    document.getElementById('notif-count').style.display = 'none';
}

// =======================================================
// 🚚 RASTREIO DE PEDIDOS (CLIENTE - LINHA DO TEMPO VISUAL)
// =======================================================

// Inicialização segura no objeto Window
window.todosOsPedidosDoCliente = [];
window.abaPedidosAtiva = 'andamento'; 

async function abrirMeusPedidosLoja() {
    // Abre o modal de pedidos
    const modal = document.getElementById('modal-my-store-orders');
    if(modal) modal.style.display = 'flex';
    
    const container = document.getElementById('my-store-orders-list');
    if(!container) return;
    
    container.innerHTML = '<div style="text-align:center; padding: 50px;"><i class="fas fa-spinner fa-spin fa-3x" style="color:#dfaf12;"></i></div>';

    try {
        const res = await fetch('/api/store/my-orders');
        const data = await res.json();

        if (data.success) {
            // ✅ CORREÇÃO AQUI: Salva diretamente na window para o renderizador enxergar!
            window.todosOsPedidosDoCliente = data.orders; 
            renderizarAbaPedidosCliente(); 
        } else {
            container.innerHTML = '<p style="text-align:center; color: red;">Erro ao carregar seus pedidos.</p>';
        }
    } catch (err) {
        container.innerHTML = '<p style="color:red; text-align:center;">Erro ao conectar com o servidor.</p>';
    }
}

// 🔄 Alterna entre a aba "Em Andamento" e "Histórico"
function mudarAbaPedidosCliente(aba) {
    window.abaPedidosAtiva = aba;
    
    const btnAndamento = document.getElementById('tab-andamento');
    const btnHistorico = document.getElementById('tab-historico');
    
    if (btnAndamento && btnHistorico) {
        if (aba === 'andamento') {
            btnAndamento.style.background = 'var(--primary-orange, #ea580c)';
            btnAndamento.style.color = 'white';
            btnAndamento.style.boxShadow = '0 4px 10px rgba(234, 88, 12, 0.3)';
            btnAndamento.style.border = 'none';
            
            btnHistorico.style.background = '#f1f5f9';
            btnHistorico.style.color = '#64748b';
            btnHistorico.style.boxShadow = 'none';
            btnHistorico.style.border = '1px solid #cbd5e1';
        } else {
            btnHistorico.style.background = '#64748b';
            btnHistorico.style.color = 'white';
            btnHistorico.style.boxShadow = '0 4px 10px rgba(100, 116, 139, 0.3)';
            btnHistorico.style.border = 'none';
            
            btnAndamento.style.background = '#f1f5f9';
            btnAndamento.style.color = '#64748b';
            btnAndamento.style.boxShadow = 'none';
            btnAndamento.style.border = '1px solid #cbd5e1';
        }
    }
    
    renderizarAbaPedidosCliente();
}

// 🎨 Desenha a lista filtrada na tela
function renderizarAbaPedidosCliente() {
    const container = document.getElementById('my-store-orders-list');
    if(!container) return;

    // Pega a lista salva de forma segura
    const listaSegura = window.todosOsPedidosDoCliente || [];

    const pedidosFiltrados = listaSegura.filter(order => {
        const status = order.status ? order.status.toLowerCase() : '';
        if (window.abaPedidosAtiva === 'andamento') {
            return status !== 'entregue' && status !== 'cancelado';
        } else {
            return status === 'entregue' || status === 'cancelado';
        }
    });

    if (pedidosFiltrados.length === 0) {
        let mensagemZero = window.abaPedidosAtiva === 'andamento' 
            ? "Nenhuma compra a caminho no momento." 
            : "Você ainda não tem compras concluídas.";
            
        container.innerHTML = `
            <div style="text-align:center; color:#64748b; padding: 40px;">
                <i class="fas fa-box-open fa-4x" style="margin-bottom:20px; opacity:0.3;"></i>
                <h4 style="margin:0; color:#0f172a;">Tudo limpo por aqui</h4>
                <p style="font-size:14px; margin-top:5px;">${mensagemZero}</p>
            </div>`;
        return;
    }

    let html = '';
    pedidosFiltrados.forEach(order => {
        let statusDisplay = order.status || 'Pendente';
        if(statusDisplay.toLowerCase() === 'pending') statusDisplay = 'Aguardando Pagamento';
        
        let step = 1; 
        if(statusDisplay.includes('Pago')) step = 2; 
        if(statusDisplay.includes('Enviado')) step = 3; 
        if(statusDisplay.includes('Entregue')) step = 4;

        let progressWidth = ((step - 1) / 3) * 100;

        html += `
            <div style="background: white; border-radius: 20px; padding: 25px; margin-bottom: 20px; box-shadow: 0 4px 15px rgba(0,0,0,0.03); border: 1px solid #e2e8f0;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 25px;">
                    <div>
                        <span style="background: #f1f5f9; color: #475569; padding: 4px 10px; border-radius: 8px; font-size: 11px; font-weight: 900;">PEDIDO #${order.id}</span>
                        <div style="font-size: 12px; color: #94a3b8; margin-top: 5px;">// Substitua a linha da data por esta:
${order.created_at ? new Date(order.created_at).toLocaleDateString('pt-BR') : 'Sem data'}</div>
                    </div>
                    <div style="text-align: right; color: #16a34a; font-weight: 900; font-size: 18px;">
                        ${order.currency_used || 'R$'} ${(order.total_brl || 0).toFixed(2)}
                    </div>
                </div>

                <div style="position: relative; display: flex; justify-content: space-between; margin-bottom: 30px; margin-top: 10px;">
                    <div style="position: absolute; top: 15px; left: 10%; right: 10%; height: 4px; background: #e2e8f0; z-index: 1; border-radius: 4px;"></div>
                    <div style="position: absolute; top: 15px; left: 10%; width: ${progressWidth}%; max-width: 80%; height: 4px; background: #10b981; z-index: 2; transition: width 1s ease-in-out; border-radius: 4px;"></div>

                    <div style="text-align: center; width: 50px; position: relative; z-index: 3;">
                        <div style="width: 34px; height: 34px; border-radius: 50%; background: ${step >= 1 ? '#10b981' : '#f1f5f9'}; color: ${step >= 1 ? 'white' : '#94a3b8'}; display: flex; align-items: center; justify-content: center; margin: 0 auto 8px auto; border: 2px solid white;"><i class="fas fa-file-invoice"></i></div>
                        <span style="font-size: 10px; font-weight: bold;">Pedido</span>
                    </div>
                    <div style="text-align: center; width: 50px; position: relative; z-index: 3;">
                        <div style="width: 34px; height: 34px; border-radius: 50%; background: ${step >= 2 ? '#10b981' : '#f1f5f9'}; color: ${step >= 2 ? 'white' : '#94a3b8'}; display: flex; align-items: center; justify-content: center; margin: 0 auto 8px auto; border: 2px solid white;"><i class="fas fa-box"></i></div>
                        <span style="font-size: 10px; font-weight: bold;">Preparo</span>
                    </div>
                    <div style="text-align: center; width: 50px; position: relative; z-index: 3;">
                        <div style="width: 34px; height: 34px; border-radius: 50%; background: ${step >= 3 ? '#3b82f6' : '#f1f5f9'}; color: ${step >= 3 ? 'white' : '#94a3b8'}; display: flex; align-items: center; justify-content: center; margin: 0 auto 8px auto; border: 2px solid white;"><i class="fas fa-truck-fast"></i></div>
                        <span style="font-size: 10px; font-weight: bold;">Em Rota</span>
                    </div>
                    <div style="text-align: center; width: 50px; position: relative; z-index: 3;">
                        <div style="width: 34px; height: 34px; border-radius: 50%; background: ${step >= 4 ? '#8b5cf6' : '#f1f5f9'}; color: ${step >= 4 ? 'white' : '#94a3b8'}; display: flex; align-items: center; justify-content: center; margin: 0 auto 8px auto; border: 2px solid white;"><i class="fas fa-check-double"></i></div>
                        <span style="font-size: 10px; font-weight: bold;">Entregue</span>
                    </div>
                </div>

                <div style="background: #f8fafc; padding: 15px; border-radius: 12px; border: 1px dashed #cbd5e1;">
                    <p style="margin: 0 0 10px 0; font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase;">O que tem no pacote:</p>
                    ${(order.items || []).map(i => `
                        <div style="font-size: 13px; color: #0f172a; margin-bottom: 5px; display: flex; align-items: center;">
                            <span style="background: #dfaf12; color: #0b4da2; width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-weight: 900; font-size: 11px; margin-right: 10px;">${i.quantity}</span> 
                            ${i.product_name}
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    });
    
    container.innerHTML = html;
}

// =======================================================
// 🛒 FINALIZAR COMPRA (CHECKOUT DA LOJA)
// =======================================================
async function processarCompraDaLoja() {
    if (typeof itensNoCarrinho === 'undefined' || itensNoCarrinho.length === 0) {
        alert("⚠️ A sua sacola está vazia!");
        return;
    }

    // Pega os dados do cliente nos campos do HTML
    const enderecoEl = document.getElementById('checkout-address');
    const telefoneEl = document.getElementById('checkout-phone');
    const nomeClienteEl = document.getElementById('user-name-display'); // Ou o campo onde tem o nome dele

    const endereco = enderecoEl ? enderecoEl.value : '';
    const telefone = telefoneEl ? telefoneEl.value : '';
    const nome = nomeClienteEl ? nomeClienteEl.innerText : 'Cliente Loja';

    if (!endereco || !telefone) {
        alert("⚠️ Por favor, preencha o seu endereço e telefone para a entrega!");
        return;
    }

    const btn = document.getElementById('btn-final-buy');
    const textoOriginal = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processando...';
    btn.disabled = true;

    try {
        // Calcula o total em BRL (o sistema da Ayla usa BRL para o PIX)
        const totalBRL = itensNoCarrinho.reduce((sum, item) => sum + (item.price_brl || 0), 0);
        const moeda = document.getElementById('currency-selector') ? document.getElementById('currency-selector').value : 'XOF';

        const response = await fetch('/api/store/checkout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                client_name: nome,
                client_phone: telefone,
                delivery_address: endereco,
                items: itensNoCarrinho, 
                total_brl: totalBRL,
                currency_used: moeda,
                payment_method: 'pix_automatico'
            })
        });

        const data = await response.json();

        if (data.success) {
    // 1. Limpa o carrinho
    itensNoCarrinho = []; 
    localStorage.removeItem('loja_carrinho'); 
    
    // 2. PREPARA O ID COM O PREFIXO "STORE-" 
    // É isso que avisa ao servidor que o pedido é da LOJA!
    document.getElementById('pay-order-id').value = 'STORE-' + data.order_id;
    
    document.getElementById('pay-amount').value = data.total_confirmado;
    document.getElementById('pay-desc').innerText = `Pedido #${data.order_id} - Total: R$ ${data.total_confirmado.toFixed(2)}`;

    // 3. Abre o modal
    document.getElementById('modal-payment').style.display = 'block';
    
    if (typeof toggleCarrinho === "function") toggleCarrinho();

} else {
    alert("❌ Erro: " + data.msg);
}
    } catch (erro) {
        console.error(erro);
        alert("📡 Erro de conexão com o servidor.");
    } finally {
        btn.innerHTML = textoOriginal;
        btn.disabled = false;
    }
}

// =======================================================
// 📋 FUNÇÃO PARA COPIAR O CÓDIGO PIX
// =======================================================
function copiarCodigoPix() {
    const inputPix = document.getElementById('pix-copia-cola-text');
    inputPix.select();
    inputPix.setSelectionRange(0, 99999); // Para telemóveis
    navigator.clipboard.writeText(inputPix.value);
    
    const btn = document.getElementById('btn-copiar-pix');
    btn.innerHTML = '<i class="fas fa-check"></i> CÓDIGO COPIADO!';
    btn.style.background = "#0b4da2";
    btn.style.color = "#dfaf12";
    
    setTimeout(() => {
        btn.innerHTML = '<i class="fas fa-copy"></i> COPIAR CÓDIGO PIX';
        btn.style.background = "#39dac4";
        btn.style.color = "#013f35";
    }, 3000);
}

// =======================================================
// ✅ RESETAR INTERFACE APÓS O PEDIDO
// =======================================================
function concluirPedidoAposPix() {
    // Garante que o carrinho está vazio
    itensNoCarrinho = []; 
    localStorage.removeItem('loja_carrinho'); 
    
    if (typeof renderizarCarrinhoLateral === "function") renderizarCarrinhoLateral();
    if (typeof atualizarContadorCarrinho === "function") atualizarContadorCarrinho();
    
    // Volta os passos do carrinho para o início para a próxima compra
    const step1 = document.getElementById('cart-step-1');
    const step2 = document.getElementById('cart-step-2');
    if (step1) step1.style.display = 'flex';
    if (step2) step2.style.display = 'none';
    
    // Fecha qualquer modal aberto e abre a lista de pedidos
    document.getElementById('modal-payment').style.display = 'none';
    if (typeof abrirMeusPedidosLoja === "function") abrirMeusPedidosLoja();
}
// =======================================================
// 🎉 A MÁGICA DOS CONFETES (QUANDO O CLIENTE RECEBE)
// =======================================================
async function confirmarRecebimentoCliente(orderId) {
    const oid = Number(orderId);
    if (!Number.isInteger(oid) || oid <= 0) return alert('ID de pedido inválido.');
    if (!confirm('Atenção: Apenas confirme se já estiver com o pacote em mãos. Deseja confirmar?')) return;

    try {
        const res = await fetch('/api/store/orders/' + encodeURIComponent(oid) + '/confirm-delivery', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        if (res.status === 401) return alert('Sessão expirada. Faça login novamente.');
        if (res.status === 429) return alert('Muitas requisições. Aguarde alguns segundos.');
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            if (typeof dispararConfetesDaAyla === 'function') dispararConfetesDaAyla();
            if (typeof abrirMeusPedidosLoja === 'function') abrirMeusPedidosLoja();
        } else {
            alert(data.msg || ('Erro ' + res.status + ' ao confirmar recebimento.'));
        }
    } catch (e) {
        console.error('Erro ao confirmar recebimento:', e);
        alert('Erro na conexão.');
    }
}

function dispararConfetesDaAyla() {
    const festas = ['🎉', '🎊', '✨', '📦', '💙'];
    
    for (let i = 0; i < 30; i++) {
        setTimeout(() => {
            const confete = document.createElement('div');
            confete.innerText = festas[Math.floor(Math.random() * festas.length)];
            confete.style.position = 'fixed';
            confete.style.left = Math.random() * 100 + 'vw';
            confete.style.top = '-50px';
            confete.style.fontSize = (Math.random() * 20 + 20) + 'px';
            confete.style.zIndex = '999999';
            confete.style.pointerEvents = 'none';
            confete.style.transition = 'top 3s linear, left 3s ease-in-out, transform 3s';
            
            document.body.appendChild(confete);
            
            setTimeout(() => {
                confete.style.top = '120vh';
                confete.style.left = (Math.random() * 100) + 'vw';
                confete.style.transform = `rotate(${Math.random() * 360}deg)`;
            }, 50);
            
            setTimeout(() => confete.remove(), 3000);
        }, i * 50);
    }
}
// Função para abrir o modal de pagamento PIX após finalizar o pedido na loja
function abrirModalPagamentoLoja(orderId, total) {
    const modal = document.getElementById('modal-payment');
    if(modal) {
        document.getElementById('pay-order-id').value = orderId;
        document.getElementById('pay-amount').value = total;
        document.getElementById('pay-desc').innerText = `Pedido #${orderId} - Total: R$ ${total.toFixed(2)}`;
        modal.style.display = 'block';
    }
}

function closePaymentModal() {
    document.getElementById('modal-payment').style.display = 'none';
    // Ao fechar, levamos o cliente para a tela de "Meus Pedidos" para ele ver o status
    abrirMeusPedidosLoja();
}
function abrirModalCarrinho() {
    const sideCart = document.getElementById('side-cart');
    const overlay = document.getElementById('cart-overlay');
    
    if (sideCart && overlay) {
        sideCart.style.right = '0'; // Faz o carrinho deslizar para dentro
        overlay.classList.remove('hidden'); // Mostra o fundo escuro
        renderizarCarrinhoLateral(); // Atualiza os itens lá dentro
    }
}

function fecharModalCarrinho() {
    const sideCart = document.getElementById('side-cart');
    const overlay = document.getElementById('cart-overlay');
    
    if (sideCart && overlay) {
        sideCart.style.right = '-100%'; // Esconde o carrinho
        overlay.classList.add('hidden'); // Esconde o fundo escuro
    }
}
// --- 🟢 FUNÇÃO WHATSAPP ---
function enviarDuvidaWhatsApp(nomeProduto) {
    const telefone = "5585"; // 👈 COLOQUE O SEU NÚMERO AQUI (com código do país)
    const mensagem = encodeURIComponent(`Olá! Tenho uma dúvida sobre o produto: *${nomeProduto}*`);
    window.open(`https://wa.me/${telefone}?text=${mensagem}`, '_blank');
}

// --- ❤️ FUNÇÃO FAVORITOS (LOCALSTORAGE) ---
// Trocamos 'let' por 'var' para evitar o erro de inicialização (ReferenceError)
var meusFavoritos = JSON.parse(localStorage.getItem('loja_favoritos')) || [];

function toggleFavorito(id) {
    // 🛡️ Trava de segurança: Se por acaso a variável falhar ao carregar, forçamos o carregamento aqui
    if (!meusFavoritos) {
        meusFavoritos = JSON.parse(localStorage.getItem('loja_favoritos')) || [];
    }

    const index = meusFavoritos.indexOf(id);
    const iconDiv = document.getElementById(`fav-${id}`);

    if (index === -1) {
        meusFavoritos.push(id);
        if (iconDiv) {
            iconDiv.style.color = "#ee4d2d"; // Fica Vermelho
            iconDiv.style.background = "#fff";
        }
    } else {
        meusFavoritos.splice(index, 1);
        if (iconDiv) {
            iconDiv.style.color = "#ccc"; // Fica Cinza
            iconDiv.style.background = "rgba(255,255,255,0.8)";
        }
    }

    // Salva no armazenamento do celular/computador
    localStorage.setItem('loja_favoritos', JSON.stringify(meusFavoritos));
    
    // Pequeno efeito visual de "pulo"
    if (iconDiv) {
        iconDiv.style.transform = "scale(1.3)";
        setTimeout(() => iconDiv.style.transform = "scale(1)", 200);
    }
}
function atualizarBarraFrete(total) {
    const metaFrete = 20000; // 👈 Valor que você quer dar frete grátis
    const msg = document.getElementById('frete-msg');
    const bar = document.getElementById('frete-bar');
    const percentTxt = document.getElementById('frete-percent');

    if (total >= metaFrete) {
        msg.innerHTML = "🎉 Parabéns! Você ganhou <b>FRETE GRÁTIS!</b>";
        bar.style.width = "100%";
        bar.style.background = "#25d366"; // Fica Verde
        percentTxt.innerText = "100%";
    } else {
        const falta = metaFrete - total;
        const percent = (total / metaFrete) * 100;
        msg.innerHTML = `Faltam <b>XOF ${falta.toFixed(0)}</b> para Frete Grátis!`;
        bar.style.width = `${percent}%`;
        bar.style.background = "#ee4d2d";
        percentTxt.innerText = `${percent.toFixed(0)}%`;
    }
}
// =======================================================
// 🛍️ NAVEGAÇÃO DA SACOLA (PASSO 1 E PASSO 2)
// =======================================================

// Função para avançar para o endereço/pagamento
function irParaCheckout() {
    // Verifica se a sacola está vazia para não deixar o cliente pagar o vazio
    // (Ajuste o nome 'itensNoCarrinho' se a sua variável se chamar 'carrinhoLoja')
    const sacola = (typeof itensNoCarrinho !== 'undefined') ? itensNoCarrinho : (typeof carrinhoLoja !== 'undefined' ? carrinhoLoja : []);
    
    if (sacola.length === 0) {
        alert("⚠️ A sua sacola está vazia! Adicione produtos antes de avançar.");
        return;
    }

    const step1 = document.getElementById('cart-step-1');
    const step2 = document.getElementById('cart-step-2');

    if (step1 && step2) {
        step1.style.display = 'none'; // Esconde a lista de produtos
        
        step2.style.display = 'flex'; // Mostra a tela de endereço/pagamento
        step2.classList.remove('hidden');
    }
}

// Função para voltar para a lista de produtos caso o cliente desista ou queira alterar
function voltarParaCarrinho() {
    const step1 = document.getElementById('cart-step-1');
    const step2 = document.getElementById('cart-step-2');

    if (step1 && step2) {
        step2.style.display = 'none'; // Esconde a tela de pagamento
        step1.style.display = 'flex'; // Mostra a lista de produtos novamente
    }
}
// ==========================================
// 🛠️ LÓGICA DE APAGAR MÚLTIPLOS VÍDEOS
// ==========================================

// Função do "Selecionar Todos" (Marca ou desmarca todos da página)
function toggleSelectAllVideos(source) {
    const checkboxes = document.querySelectorAll('.video-checkbox');
    checkboxes.forEach(cb => cb.checked = source.checked);
    checkVideoSelection(); // Atualiza o botão vermelho
}

// Verifica quantos estão selecionados e mostra o botão
function checkVideoSelection() {
    const checkboxes = document.querySelectorAll('.video-checkbox:checked');
    const btnBulk = document.getElementById('btn-bulk-delete');
    const countSpan = document.getElementById('count-selected');
    
    if (checkboxes.length > 0) {
        if(btnBulk) btnBulk.style.display = 'inline-block';
        if(countSpan) countSpan.innerText = checkboxes.length;
    } else {
        if(btnBulk) btnBulk.style.display = 'none';
    }
    
    // Se o utilizador desmarcar um manualmente, desmarca o "Selecionar Todos" lá do topo
    const allCheckboxes = document.querySelectorAll('.video-checkbox');
    const selectAll = document.getElementById('selectAllVideos');
    if (selectAll) {
        selectAll.checked = (checkboxes.length === allCheckboxes.length && allCheckboxes.length > 0);
    }
}

// O gatilho que apaga tudo o que foi selecionado
async function deleteSelectedVideos() {
    const checkboxes = document.querySelectorAll('.video-checkbox:checked');
    if (checkboxes.length === 0) return;

    if (!confirm(`⚠️ Atenção: Tem certeza que deseja apagar ${checkboxes.length} vídeos de uma vez? Essa ação é permanente!`)) {
        return;
    }

    // Cria um pacote com os IDs e nomes dos ficheiros para o servidor
    const videosToTrash = [];
    checkboxes.forEach(cb => {
        videosToTrash.push({
            id: cb.value,
            filename: cb.getAttribute('data-filename')
        });
    });

    const btnBulk = document.getElementById('btn-bulk-delete');
    const txtOld = btnBulk.innerHTML;
    btnBulk.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Apagando...';
    btnBulk.disabled = true;

    try {
        const res = await fetch('/api/videos/delete-bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videos: videosToTrash })
        });
        const data = await res.json();

        if (data.success) {
            alert(`✅ ${checkboxes.length} vídeos apagados com sucesso! O seu disco está mais limpo.`);
            
            // Esconde o botão e desmarca a caixa principal
            btnBulk.style.display = 'none';
            const selectAll = document.getElementById('selectAllVideos');
            if(selectAll) selectAll.checked = false;
            
            // Atualiza a tabela instantaneamente
            loadAdminVideos(); 
        } else {
            alert("❌ Erro ao apagar: " + data.msg);
        }
    } catch (error) {
        alert("📡 Erro de conexão ao tentar apagar os vídeos.");
    } finally {
        btnBulk.innerHTML = txtOld;
        btnBulk.disabled = false;
    }
}
// ==========================================
// FUNÇÃO EXCLUSIVA DO PAINEL DO CLIENTE (COM CÂMBIO EM TEMPO REAL 🌍)
// ==========================================
async function loadClientInvoices(loteFiltro = '') {
    const tbody = document.getElementById('client-invoices-list');
    if(!tbody) return; 

    // Descobre qual moeda o cliente quer ver agora
    const comboMoeda = document.getElementById('moeda-fatura');
    const moedaSelecionada = comboMoeda ? comboMoeda.value : 'BRL';

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center">Carregando cotação atualizada e faturas... <i class="fas fa-spinner fa-spin"></i></td></tr>';

    try {
        // 🌍 1. MÁGICA DA COTAÇÃO EM TEMPO REAL
        let taxaConversao = 1;
        let simboloMoeda = 'R$';
        
        if (moedaSelecionada !== 'BRL') {
            try {
                // Puxa a cotação oficial do dia baseada no Real (BRL)
                const resCotacao = await fetch('https://open.er-api.com/v6/latest/BRL');
                const dadosCotacao = await resCotacao.json();
                
                taxaConversao = dadosCotacao.rates[moedaSelecionada] || 1;
                
                if(moedaSelecionada === 'XOF') simboloMoeda = 'CFA';
                if(moedaSelecionada === 'EUR') simboloMoeda = '€';
                if(moedaSelecionada === 'USD') simboloMoeda = '$';
            } catch(e) {
                console.log("Erro ao buscar cotação. Usando Real Brasileiro por segurança.");
                taxaConversao = 1;
                simboloMoeda = 'R$';
            }
        }

        // 2. BUSCA AS FATURAS NO SERVIDOR (com tratamento real de 401/429, abas e anti-XSS)
        const moedaEl = document.getElementById('moeda-fatura');
        const moedaAtual = (moedaEl && moedaEl.value ? moedaEl.value : 'BRL').toUpperCase();
        const res = await fetch('/api/invoices/my_invoices');
        if (res.status === 401) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state error"><strong>Sessão expirada</strong>Faça login novamente para acessar suas faturas.<br><button type="button" onclick="window.location.href=\'/\'">Ir para login</button></div></td></tr>';
            return;
        }
        if (res.status === 429) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state error"><strong>Muitos acessos ao mesmo tempo</strong>Aguarde alguns segundos e tente atualizar novamente.<br><button type="button" onclick="loadClientInvoices()">Tentar novamente</button></div></td></tr>';
            return;
        }
        if (!res.ok) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state error"><strong>Não foi possível carregar suas faturas</strong>Erro ' + Number(res.status) + ' no servidor. Tente novamente em instantes.<br><button type="button" onclick="loadClientInvoices()">Tentar novamente</button></div></td></tr>';
            return;
        }

        const list = await res.json();
        if (!Array.isArray(list)) {
            tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state error"><strong>Resposta inesperada do servidor</strong>Não foi possível exibir suas faturas agora.<br><button type="button" onclick="loadClientInvoices()">Tentar novamente</button></div></td></tr>';
            return;
        }

        if (typeof window.mcInvoiceTab === 'undefined') {
            window.mcInvoiceTab = window.verHistoricoCompleto ? 'all' : 'pending';
        } else if (window.verHistoricoCompleto) {
            window.mcInvoiceTab = 'all';
        }

        window._mcInvState = {
            list,
            taxaConversao: Number.isFinite(Number(taxaConversao)) && Number(taxaConversao) > 0 ? Number(taxaConversao) : 1,
            simboloMoeda: simboloMoeda || 'R$',
            moedaAtual,
            loteFiltro: loteFiltro || ''
        };
        mcRenderClientInvoices(window._mcInvState);

    } catch (err) {
        console.error(err);
        tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state error"><strong>Erro de conexão</strong>Verifique sua internet e tente novamente.<br><button type="button" onclick="loadClientInvoices()">Tentar novamente</button></div></td></tr>';
    }
}

function mcEscHtml(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function mcNormInvStatus(st) {
    const s = String(st || '').toLowerCase().trim();
    if (s === 'approved' || s === 'pago' || s === 'paid') return 'approved';
    if (s === 'in_review' || s === 'em_analise' || s === 'analyzing' || s === 'analysis') return 'in_review';
    if (s === 'pending' || s === 'pendente') return 'pending';
    return 'other';
}

function mcRenderClientInvoices(state) {
    const tbody = document.getElementById('client-invoices-list');
    if (!tbody || !state) return;

    const { list, taxaConversao, simboloMoeda, moedaAtual, loteFiltro } = state;
    const fmtVal = (v) => {
        const n = Number(v) || 0;
        const dec = moedaAtual === 'XOF' ? 0 : 2;
        return n.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    };
    const fmtBrl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const baseList = (loteFiltro && loteFiltro !== '')
        ? list.filter(inv => (inv.lote || 'Sem Lote') === loteFiltro)
        : list;

    const counts = { pending: 0, in_review: 0, approved: 0, all: baseList.length };
    const sums = { pending: 0, in_review: 0, approved: 0 };
    baseList.forEach(inv => {
        const st = mcNormInvStatus(inv.status);
        const brl = parseFloat(inv.amount) || 0;
        if (st === 'pending' || st === 'in_review' || st === 'approved') {
            counts[st]++;
            sums[st] += brl;
        }
    });

    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt('mc-inv-count-pending', String(counts.pending));
    setTxt('mc-inv-count-review', String(counts.in_review));
    setTxt('mc-inv-count-approved', String(counts.approved));
    setTxt('mc-inv-count-all', String(counts.all));
    setTxt('mc-bill-kpi-pending', simboloMoeda + ' ' + fmtVal(sums.pending * taxaConversao));
    setTxt('mc-bill-kpi-review', simboloMoeda + ' ' + fmtVal(sums.in_review * taxaConversao));
    setTxt('mc-bill-kpi-paid', simboloMoeda + ' ' + fmtVal(sums.approved * taxaConversao));

    const note = document.getElementById('mc-bill-currency-note');
    const noteTxt = document.getElementById('mc-bill-currency-note-text');
    if (note) {
        if (moedaAtual !== 'BRL') {
            note.classList.add('show');
            if (noteTxt) noteTxt.textContent = 'Valores em ' + moedaAtual + ' apenas para referência. Pagamentos via Pix no Brasil são sempre cobrados em Reais (R$).';
        } else {
            note.classList.remove('show');
        }
    }

    const activeTab = window.mcInvoiceTab || 'pending';
    document.querySelectorAll('.mc-bill-tab').forEach(btn => {
        const on = btn.getAttribute('data-inv-tab') === activeTab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    const filtered = activeTab === 'all'
        ? baseList
        : baseList.filter(inv => mcNormInvStatus(inv.status) === activeTab);

    if (filtered.length === 0) {
        const emptyMsg = activeTab === 'pending' && counts.approved > 0
            ? 'Nenhuma fatura pendente no momento. Você tem ' + counts.approved + ' fatura(s) paga(s) na aba Pagas.'
            : (activeTab === 'in_review'
                ? 'Nenhum comprovante em análise agora.'
                : (activeTab === 'approved'
                    ? 'Nenhuma fatura paga registrada ainda.'
                    : 'Nenhuma fatura encontrada' + (loteFiltro ? ' para este envio.' : '.')));
        const goPaidBtn = (activeTab === 'pending' && counts.approved > 0)
            ? '<br><button type="button" onclick="setClientInvoiceTab(\'approved\')">Ver faturas pagas</button>'
            : '';
        tbody.innerHTML = '<tr><td colspan="5" class="mc-bill-state-cell"><div class="mc-bill-state"><strong>Tudo tranquilo por aqui</strong>' + mcEscHtml(emptyMsg) + goPaidBtn + '</div></td></tr>';
        return;
    }

    const rowsHtml = filtered.map(inv => {
        const st = mcNormInvStatus(inv.status);
        const rawId = String(inv.id == null ? '' : inv.id);
        const rawDesc = inv.box_code ? ('Box ' + inv.box_code) : ('Fatura #' + rawId);
        const escId = mcEscHtml(rawId);
        const escDesc = mcEscHtml(rawDesc);
        const loteHtml = inv.lote ? '<span class="mc-bill-lote">' + mcEscHtml(inv.lote) + '</span>' : '';
        const valorEmReais = parseFloat(inv.amount) || 0;
        const valorConvertido = valorEmReais * taxaConversao;
        const brlSubHtml = moedaAtual !== 'BRL' ? '<span class="mc-bill-brl-sub">Pix: R$ ' + fmtBrl(valorEmReais) + '</span>' : '';

        let statusHtml = '';
        let actionHtml = '';
        if (st === 'approved') {
            statusHtml = '<span class="mc-bill-badge approved"><i class="fas fa-check-circle"></i> Pago</span>';
            actionHtml = '<button type="button" class="mc-bill-btn-receipt" onclick="showSection(\'receipts-view\')"><i class="fas fa-file-invoice"></i> Ver recibo</button>';
        } else if (st === 'in_review') {
            statusHtml = '<span class="mc-bill-badge in_review"><i class="fas fa-clock"></i> Em análise</span>';
            actionHtml = '<span style="color:#64748b; font-size:12px; font-weight:600;">Aguardando confirmação</span>';
        } else if (st === 'pending') {
            statusHtml = '<span class="mc-bill-badge pending"><i class="fas fa-hourglass-half"></i> Pendente</span>';
            actionHtml = '<button type="button" class="mc-bill-btn-pay" data-inv-id="' + escId + '" data-inv-desc="' + escDesc + '" data-inv-amount="' + mcEscHtml(String(valorEmReais)) + '" onclick="openPaymentModal(this.dataset.invId, this.dataset.invDesc, this.dataset.invAmount)"><i class="fas fa-qrcode"></i> Pagar</button>';
        } else {
            statusHtml = '<span class="mc-bill-badge other">Cancelado</span>';
            actionHtml = '<span style="color:#94a3b8;">—</span>';
        }

        return '<tr>'
            + '<td data-label="Código"><span class="mc-bill-code">#' + escId + '</span></td>'
            + '<td data-label="Referência"><div class="mc-bill-ref">' + escDesc + '</div>' + loteHtml + '</td>'
            + '<td data-label="Valor"><div class="mc-bill-amt">' + mcEscHtml(simboloMoeda) + ' ' + fmtVal(valorConvertido) + '</div>' + brlSubHtml + '</td>'
            + '<td data-label="Status">' + statusHtml + '</td>'
            + '<td data-label="Ação">' + actionHtml + '</td>'
            + '</tr>';
    });

    tbody.innerHTML = rowsHtml.join('');
}

window.setClientInvoiceTab = function(tab) {
    window.mcInvoiceTab = tab || 'pending';
    window.verHistoricoCompleto = (window.mcInvoiceTab === 'all');
    if (window._mcInvState) {
        mcRenderClientInvoices(window._mcInvState);
    } else if (typeof loadClientInvoices === 'function') {
        loadClientInvoices();
    }
};
// =======================================================
// 🛍️ MÁGICA DO CARRINHO PERSISTENTE (NUNCA DESAPARECE)
// =======================================================

function salvarCarrinhoNaMemoriaDoCelular() {
    // Pega a lista do carrinho e guarda na memória local (localStorage) do navegador
    localStorage.setItem('Mané Cargo_carrinho_v1', JSON.stringify(itensNoCarrinho));
}

function recuperarCarrinhoDaMemoriaDoCelular() {
    // Tenta puxar o que estava salvo no navegador
    const carrinhoSalvo = localStorage.getItem('Mané Cargo_carrinho_v1');
    
    if (carrinhoSalvo) {
        try {
            // Transforma o texto guardado de volta numa lista real
            itensNoCarrinho = JSON.parse(carrinhoSalvo);
            
            // Atualiza o contador vermelho que fica flutuando na tela
            atualizarContadorCarrinho();
            
            // Desenha os itens dentro da sacola invisível
            renderizarCarrinhoLateral(); 
            
            console.log("🛍️ Carrinho recuperado com sucesso!", itensNoCarrinho.length, "itens.");
        } catch (e) {
            console.error("Erro ao ler o carrinho da memória. Limpando...", e);
            itensNoCarrinho = [];
        }
    }
}
// ==========================================================
// 💎 MODO CATÁLOGO VIP 3D - LÓGICA E EFEITOS CINEMATOGRÁFICOS
// ==========================================================

async function carregarLojaVip() {
    const gridVip = document.getElementById('vip-products-grid');
    if (!gridVip) return;

    // Se os produtos ainda não estiverem na memória do telemóvel, vamos buscá-los ao Banco de Dados AGORA!
    if (!window.produtosOriginais || window.produtosOriginais.length === 0) {
        gridVip.innerHTML = '<div style="text-align:center; padding:50px;"><i class="fas fa-spinner fa-spin fa-2x" style="color:#d4af37;"></i><p style="color:white; margin-top:10px;">A importar coleção premium...</p></div>';
        
        try {
            // 🔄 CORREÇÃO AQUI: Mudamos para a rota exclusiva de clientes que entrega o formato { success: true }
            const response = await fetch('/api/loja/produtos-clientes');
            const data = await response.json();
            
            if (data.success) {
                window.produtosOriginais = data.products; // Guarda na memória com sucesso!
            } else {
                gridVip.innerHTML = '<p style="color:#ff4c4c; text-align:center;">Erro ao carregar a coleção. Tente novamente.</p>';
                return;
            }
        } catch (erro) {
            console.error("Erro na rota da loja:", erro);
            gridVip.innerHTML = '<p style="color:#ff4c4c; text-align:center;">Erro de conexão com a loja.</p>';
            return;
        }
    }

    // Agora que temos certeza que os produtos existem, desenhamos a vitrine!
    let html = '';
    window.produtosOriginais.forEach(p => {
        // Blindagem de moedas: Aceita tanto o seletor da loja quanto o das faturas
        const moedaElement = document.getElementById('currency-selector') || document.getElementById('moeda-fatura');
        const moeda = moedaElement ? moedaElement.value : 'BRL';
        let precoFinal = p.price_brl;
        let simbolo = 'R$';
        const cotacoes = window.COTACAO || { XOF: 120, EUR: 0.18, USD: 0.20 };
        
        if (moeda === 'CFA' || moeda === 'XOF') { precoFinal = p.price_brl * cotacoes.XOF; simbolo = 'CFA'; }
        else if (moeda === 'EUR') { precoFinal = p.price_brl * cotacoes.EUR; simbolo = '€'; }
        else if (moeda === 'USD') { precoFinal = p.price_brl * cotacoes.USD; simbolo = '$'; }

        html += `
            <div onclick="abrirProdutoVip3D(${p.id}, '${simbolo}', ${precoFinal})" style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 20px; padding: 20px; text-align: center; cursor: pointer; transition: all 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);" onmouseover="this.style.transform='scale(1.05) translateY(-5px)'; this.style.background='rgba(255,255,255,0.1)';" onmouseout="this.style.transform='scale(1) translateY(0)'; this.style.background='rgba(255,255,255,0.05)';">
                <img src="${p.image_url || '/logo.png'}" style="width: 120px; height: 120px; object-fit: cover; border-radius: 50%; box-shadow: 0 15px 25px rgba(0,0,0,0.5); margin-bottom: 15px; border: 3px solid rgba(212, 175, 55, 0.3);">
                <h4 style="color: white; margin: 0; font-size: 14px; text-transform: uppercase; letter-spacing: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${p.name}</h4>
                <p style="color: #d4af37; margin: 8px 0 0 0; font-weight: 900; font-size: 16px; text-shadow: 0 2px 5px rgba(0,0,0,0.5);">${simbolo} ${precoFinal.toFixed(2)}</p>
            </div>
        `;
    });
    
    gridVip.innerHTML = html;
}

// 🎩 A MÁGICA: O PRODUTO SALTA DO ECRÃ (OTIMIZADO)
function abrirProdutoVip3D(id, simbolo, preco) {
    const produto = window.produtosOriginais.find(p => p.id === id);
    if(!produto) return;

    let overlay = document.getElementById('vip-3d-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'vip-3d-overlay';
        overlay.style.position = 'fixed';
        overlay.style.top = '0'; overlay.style.left = '0';
        overlay.style.width = '100vw'; overlay.style.height = '100vh';
        
        // Fundo escuro sólido em vez de Blur pesado (Resolve 99% dos travamentos!)
        overlay.style.background = 'rgba(10, 25, 49, 0.98)';
        
        overlay.style.zIndex = '999999';
        overlay.style.display = 'flex';
        overlay.style.flexDirection = 'column';
        overlay.style.justifyContent = 'center';
        overlay.style.alignItems = 'center';
        overlay.style.opacity = '0';
        overlay.style.transition = 'opacity 0.4s ease';
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div style="position: absolute; top: 40px; right: 40px; cursor: pointer; color: rgba(255,255,255,0.7); font-size: 35px; transition: 0.3s;" onclick="fecharProdutoVip3D()">
            <i class="fas fa-times"></i>
        </div>
        
        <img src="${produto.image_url || '/logo.png'}" style="width: 280px; height: 280px; object-fit: cover; border-radius: 30px; box-shadow: 0 20px 50px rgba(0,0,0,0.8); border: 2px solid rgba(255,255,255,0.1); transform: scale(0.3) translateY(200px) rotateY(60deg) rotateX(-20deg); opacity: 0; transition: all 0.8s cubic-bezier(0.34, 1.56, 0.64, 1);" id="vip-3d-img">
        
        <div id="vip-3d-info" style="text-align: center; margin-top: 40px; transform: translateY(60px); opacity: 0; transition: all 0.7s ease 0.3s; padding: 0 20px;">
            <h2 style="color: white; font-size: 32px; font-weight: 900; margin: 0;">${produto.name}</h2>
            <p style="color: #d4af37; font-size: 28px; font-weight: 900; margin: 15px 0;">${simbolo} ${preco.toFixed(2)}</p>
            <p style="color: #cbd5e1; font-size: 15px; max-width: 350px; margin: 0 auto 35px auto; line-height: 1.6;">${produto.description || 'Produto premium exclusivo Mané Cargo.'}</p>
            
            <button onclick="adicionarAoCarrinho(${produto.id}); fecharProdutoVip3D();" style="background: linear-gradient(135deg, #d4af37, #f1db8a); color: #0b4da2; border: none; padding: 18px 45px; border-radius: 50px; font-size: 16px; font-weight: 900; cursor: pointer; box-shadow: 0 10px 20px rgba(212, 175, 55, 0.4); margin-top: 20px;">
                <i class="fas fa-shopping-cart" style="margin-right: 10px;"></i> ADICIONAR À SACOLA
            </button>
        </div>
    `;

    overlay.style.display = 'flex';
    
    setTimeout(() => {
        overlay.style.opacity = '1';
        const img = document.getElementById('vip-3d-img');
        const info = document.getElementById('vip-3d-info');
        img.style.transform = 'scale(1) translateY(0) rotateY(0deg) rotateX(0deg)';
        img.style.opacity = '1';
        info.style.transform = 'translateY(0)';
        info.style.opacity = '1';
    }, 50);
}

// 🎬 Encerra a Magia Suavemente
function fecharProdutoVip3D() {
    const overlay = document.getElementById('vip-3d-overlay');
    if (overlay) {
        const img = document.getElementById('vip-3d-img');
        const info = document.getElementById('vip-3d-info');
        
        // Faz a imagem "cair" e girar para trás
        img.style.transform = 'scale(0.3) translateY(200px) rotateY(-60deg) rotateX(20deg)';
        img.style.opacity = '0';
        
        // Esconde as informações
        info.style.transform = 'translateY(60px)';
        info.style.opacity = '0';
        
        // Remove o fundo desfocado
        overlay.style.opacity = '0';

        setTimeout(() => {
            overlay.style.display = 'none';
        }, 500); // Tempo equivalente ao CSS
    }
}
// ==========================================
// 🗑️ APAGAR FATURAS EM MASSA (CÓDIGO BLINDADO)
// ==========================================
window.estadoSelecaoFaturas = false; // <-- Agora pendurado no window (zero erros!)

function alternarSelecaoFaturas(checkboxClicado) {
    // Se clicou na caixinha do cabeçalho, segue o estado dela. Se clicou no botão azul, inverte tudo.
    if (checkboxClicado && checkboxClicado.type === 'checkbox') {
        window.estadoSelecaoFaturas = checkboxClicado.checked;
    } else {
        window.estadoSelecaoFaturas = !window.estadoSelecaoFaturas;
    }

    document.querySelectorAll('.invoice-check').forEach(caixa => {
        caixa.checked = window.estadoSelecaoFaturas;
    });

    // Atualiza as caixinhas dos cabeçalhos para acompanharem o botão
    document.querySelectorAll('th input[type="checkbox"]').forEach(chk => {
        chk.checked = window.estadoSelecaoFaturas;
    });
}

async function apagarFaturasSelecionadas() {
    const marcados = document.querySelectorAll('.invoice-check:checked');
    
    if (marcados.length === 0) {
        return alert("⚠️ Selecione pelo menos uma fatura para apagar.");
    }

    if (!confirm(`Tem a certeza que deseja APAGAR DEFINITIVAMENTE estas ${marcados.length} faturas?`)) {
        return;
    }

    const idsParaApagar = [];
    marcados.forEach(checkbox => {
        idsParaApagar.push(checkbox.value);
    });

    try {
        const res = await fetch('/api/invoices/bulk-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: idsParaApagar })
        });
        
        const data = await res.json();
        
        if (data.success) {
            alert("✅ Faturas apagadas com sucesso!");
            window.estadoSelecaoFaturas = false; // Reseta a variável
            
            // Tira a marcação das caixas do cabeçalho
            document.querySelectorAll('th input[type="checkbox"]').forEach(chk => {
                chk.checked = false;
            });
            
            loadInvoices(); // Recarrega as tabelas atualizadas
        } else {
            alert("Erro ao apagar: " + data.message);
        }
    } catch (e) {
        console.error(e);
        alert("Erro de conexão com o servidor ao tentar apagar as faturas.");
    }
}
// ========================================================
// 🗑️ APAGAR ENCOMENDAS EM MASSA
// ========================================================
async function apagarEncomendasSelecionadas() {
    const marcados = document.querySelectorAll('.order-checkbox:checked, #orders-list input[type="checkbox"]:checked');
    const idsParaApagar = [...new Set(Array.from(marcados).map(cb => Number(cb.value)).filter(n => n > 0))];

    if (idsParaApagar.length === 0) {
        return alert("⚠️ Selecione pelo menos uma encomenda para apagar.");
    }

    if (!confirm(`Tem certeza que deseja APAGAR DEFINITIVAMENTE estas ${idsParaApagar.length} encomendas? Os códigos ficarão livres para reutilização.`)) {
        return;
    }

    try {
        const res = await fetch('/api/orders/bulk-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: idsParaApagar })
        });

        const data = await res.json();

        if (data.success) {
            alert("✅ Encomendas apagadas com sucesso! Os códigos já podem ser reutilizados.");
            window.estadoSelecaoEncomendas = false;
            const chkMaster = document.getElementById('selectAllOrders');
            if (chkMaster) chkMaster.checked = false;
            const bulkBar = document.getElementById('bulk-action-container');
            if (bulkBar) bulkBar.style.display = 'none';
            loadOrders();
        } else {
            alert("Erro ao apagar: " + (data.message || "Falha no servidor."));
        }
    } catch (e) {
        console.error(e);
        alert("Erro de conexão com o servidor ao tentar apagar.");
    }
}
// ==========================================
// SISTEMA DA VITRINE VIP
// ==========================================

// 1. Função para abrir o modal quando clica num produto
function abrirProdutoVIP(imagem, titulo, descricao, preco) {
    const modal = document.getElementById('modal-produto-premium');
    const card = modal.querySelector('.produto-card-glass');
    
    // Preenche os dados
    document.getElementById('vip-prod-img').src = imagem;
    document.getElementById('vip-prod-title').innerText = titulo;
    document.getElementById('vip-prod-desc').innerText = descricao;
    document.getElementById('vip-prod-price').innerText = preco;

    // Mostra o modal com animação
    modal.classList.remove('hidden');
    // Pequeno atraso para a animação funcionar
    setTimeout(() => {
        modal.style.opacity = '1';
        card.style.transform = 'scale(1)';
    }, 10);
}

// 2. Função para fechar o modal
function fecharModalProduto() {
    const modal = document.getElementById('modal-produto-premium');
    const card = modal.querySelector('.produto-card-glass');
    
    modal.style.opacity = '0';
    card.style.transform = 'scale(0.8)';
    
    setTimeout(() => {
        modal.classList.add('hidden');
    }, 400); // Espera a animação terminar antes de esconder
}

// 3. O GUARDA-COSTAS DA COMPRA (Verifica Login)
function tentarComprar() {
    // Verifica se a variável currentUser (que você já usa no sistema) está vazia
    if (!window.currentUser) {
        // Usuário NÃO está logado!
        fecharModalProduto(); // Fecha o produto
        
        alert("🔒 Acesso Restrito! Faça login ou crie uma conta grátis para finalizar sua compra.");
        
        // Puxa a tela de login que você me enviou
        const loginScreen = document.getElementById('login-screen'); 
        // ou window.location.href = 'index.html'; dependendo de como está sua estrutura
        if(loginScreen) {
            loginScreen.classList.remove('hidden');
        } else {
            window.location.href = '/'; // Manda pro login se for página separada
        }
    } else {
        // Usuário ESTÁ logado!
        alert("✅ Produto adicionado ao carrinho com sucesso!");
        // Aqui você chama a sua função de adicionar ao carrinho!
        // Ex: adicionarAoCarrinho(produtoAtual);
    }
}
// --- 🌍 SISTEMA DO RADAR DE RASTREAMENTO REAL (CONECTADO AO BD) ---
        async function iniciarRastreamento() {
            // Pega o código digitado (ex: 15 ou MC-15) e limpa para deixar só o número
            let codigoDigitado = document.getElementById('track-code').value.trim();
            let idPedido = codigoDigitado.replace(/\D/g, ''); // Extrai apenas os números

            if(!idPedido) return alert("Por favor, digite o número do seu pedido (Ex: 15).");

            document.getElementById('radar-progress-container').style.display = 'flex';
            const statusBar = document.getElementById('radar-bar');
            const plane = document.getElementById('radar-plane');
            const statusText = document.getElementById('radar-status');
            
            statusText.innerText = "Buscando nos servidores da Mané Cargo... 🛰️";
            statusText.style.color = "var(--gold)";
            statusText.style.opacity = '1';
            
            // Reseta a barra para o início enquanto busca
            statusBar.style.width = '0%';
            plane.style.left = '0%';

            try {
                // 🚀 PUXA OS PEDIDOS REAIS DO BANCO DE DADOS
                const res = await fetch('/api/store/my-orders');
                const data = await res.json();

                if (data.success) {
                    // Tenta achar o pedido com o ID correspondente
                    const pedidoReal = data.orders.find(o => o.id.toString() === idPedido);

                    if (pedidoReal) {
                        const status = pedidoReal.status ? pedidoReal.status.toLowerCase() : 'pendente';
                        
                        setTimeout(() => {
                            if (status.includes('entregue')) {
                                statusBar.style.width = '100%';
                                plane.style.left = '100%';
                                statusText.innerText = "✅ Aterrissou e Entregue em Bissau!";
                                statusText.style.color = "#00ff66";
                            } 
                            else if (status.includes('enviado') || status.includes('rota')) {
                                statusBar.style.width = '60%';
                                plane.style.left = '60%';
                                statusText.innerText = "✈️ Carga sobrevoando o Atlântico (Em Voo)";
                                statusText.style.color = "var(--gold)";
                            } 
                            else {
                                // Pago, Pendente, etc. Fica no Brasil (Início)
                                statusBar.style.width = '15%';
                                plane.style.left = '15%';
                                statusText.innerText = "📦 Preparando no Armazém Seguro (Brasil)";
                                statusText.style.color = "var(--gold)";
                            }
                        }, 1000); // Dá 1 segundo de suspense cinematográfico
                    } else {
                        statusText.innerText = "❌ Pedido não encontrado ou não pertence a você.";
                        statusText.style.color = "#ff4d4d";
                    }
                } else {
                    statusText.innerText = "🔒 Faça login no painel principal para rastrear.";
                    statusText.style.color = "#ff4d4d";
                }
            } catch (err) {
                statusText.innerText = "❌ Erro ao conectar com o satélite. Tente de novo.";
                statusText.style.color = "#ff4d4d";
            }
        }
        // =======================================================
// INTERAÇÕES DA GESTÃO DE MORADAS (FRONTEND)
// =======================================================

// Carrega as moradas sempre que abrir o perfil ou o carrinho
async function carregarMoradasCliente() {
    const container = document.getElementById('lista-moradas-cliente');
    if(!container) return;

    try {
        const res = await fetch('/api/store/my-addresses');
        const data = await res.json();

        if(data.success && data.addresses.length > 0) {
            container.innerHTML = data.addresses.map(adr => `
                <div style="border: 1px solid #e2e8f0; padding: 12px 15px; border-radius: 12px; display: flex; justify-content: space-between; align-items: center; background: #fff;">
                    <div>
                        <span style="background: #ee4d2d; color: white; font-size: 10px; font-weight: 900; padding: 2px 6px; border-radius: 5px; text-transform: uppercase;">${adr.label}</span>
                        <strong style="display:block; font-size:14px; margin-top:5px; color:#0f172a;">${adr.recipient_name}</strong>
                        <p style="margin:2px 0 0 0; font-size:13px; color:#64748b;">${adr.street}, ${adr.city} - ${adr.country}</p>
                        <span style="font-size:11px; color:#94a3b8;"><i class="fas fa-phone"></i> ${adr.phone || 'Sem tlf'}</span>
                    </div>
                    <button onclick="eliminarMorada(${adr.id})" style="background:none; border:none; color:#ef4444; cursor:pointer; font-size:16px;">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                </div>
            `).join('');
            
            // Se houver um seletor de moradas no modal de fechar carrinho, atualiza-o também!
            atualizarSeletorMoradasCarrinho(data.addresses);
        } else {
            container.innerHTML = `<p style="text-align:center; color:#94a3b8; font-size:13px; padding:10px;">Nenhuma morada guardada ainda.</p>`;
        }
    } catch (e) {
        console.log("Erro ao processar moradas:", e);
    }
}

// Envia a nova morada preenchida para o Servidor
async function salvarNovaMorada() {
    const payload = {
        label: document.getElementById('adr-label').value,
        recipient_name: document.getElementById('adr-name').value,
        phone: document.getElementById('adr-phone').value,
        street: document.getElementById('adr-street').value,
        city: document.getElementById('adr-city').value,
        country: document.getElementById('adr-country').value,
        zip_code: ''
    };

    if(!payload.label || !payload.recipient_name || !payload.street) {
        alert("Por favor, dê um título (Ex: Casa) e preencha o Nome e Rua.");
        return;
    }

    const res = await fetch('/api/store/save-address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if(data.success) {
        // Limpa campos
        ['adr-label','adr-name','adr-phone','adr-street','adr-city','adr-country'].forEach(id => document.getElementById(id).value = '');
        carregarMoradasCliente(); // Recarrega a lista
    } else {
        alert("Erro ao salvar: " + data.message);
    }
}

// Eliminar morada
async function eliminarMorada(id) {
    if(!confirm("Deseja eliminar esta morada?")) return;
    const res = await fetch(`/api/store/delete-address/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if(data.success) carregarMoradasCliente();
}
function atualizarSeletorMoradasCarrinho(addresses) {
    const select = document.getElementById('checkout-seletor-morada');
    if(!select) return;
    
    // Mantém apenas a primeira opção padrão
    select.innerHTML = '<option value="">-- Selecione uma morada guardada --</option>';
    
    addresses.forEach(adr => {
        const opt = document.createElement('option');
        opt.value = JSON.stringify(adr);
        opt.innerText = `📍 [${adr.label.toUpperCase()}] - ${adr.street}, ${adr.city}`;
        select.appendChild(opt);
    });
}

// Quando o cliente escolhe a morada na caixinha, ela preenche os dados do envio automaticamente!
function autofillMoradaSelecionada(elemento) {
    if(!elemento.value) return;
    const adr = JSON.parse(elemento.value);
    
    // Se tu tiveres campos de texto para morada no formulário final do carrinho, preenche-os:
    const campoDestinoCompleto = document.getElementById('input-entrega-carrinho');
    if(campoDestinoCompleto) {
        campoDestinoCompleto.value = `${adr.recipient_name} | Tel: ${adr.phone} | ${adr.street}, ${adr.city} - ${adr.country}`;
    }
}
// =======================================================
// 🛍️ FINALIZAR COMPRA COM A CICÍ (COM MORADA INTELIGENTE)
// =======================================================
function finalizarCompraComAyla() {
    // 1. Verifica se o carrinho tem produtos
    if (!itensNoCarrinho || itensNoCarrinho.length === 0) {
        alert("O seu carrinho está vazio! Adicione algumas mercadorias primeiro.");
        return;
    }

    // 2. Lê a morada que o cliente selecionou na caixinha
    const seletorMorada = document.getElementById('checkout-seletor-morada');
    let textoMorada = "📍 *Entrega:* A combinar no chat com a Ayla"; // Texto padrão caso ele não selecione nada
    
    if (seletorMorada && seletorMorada.value) {
        try {
            // Transforma o texto escondido de volta num objeto de morada
            const adr = JSON.parse(seletorMorada.value);
            textoMorada = `📍 *ENTREGAR EM:* [${adr.label.toUpperCase()}]\n👤 *Recebedor:* ${adr.recipient_name}\n📞 *Contacto:* ${adr.phone}\n🏠 *Endereço:* ${adr.street}, ${adr.city} - ${adr.country}`;
        } catch (e) {
            console.error("Erro ao ler a morada:", e);
        }
    } else {
        // Se a caixinha existe mas ele não escolheu nenhuma morada
        alert("⚠️ Por favor, selecione uma Morada de Entrega antes de fechar o pedido!");
        return; // Pára a função para ele ir escolher a morada
    }

    // 3. Monta a mensagem mágica para o WhatsApp
    let texto = "🛍️ *NOVO PEDIDO - MANÉ CARGO* 🛍️\n\nOlá Ayla! Gostaria de fechar o meu carrinho de compras:\n\n";
    
    let total = 0;
    itensNoCarrinho.forEach(item => {
        const preco = parseFloat(item.price_brl || item.price || 0);
        total += preco;
        texto += `📦 1x *${item.name}* - R$ ${preco.toFixed(2)}\n`;
    });

    texto += `\n💰 *TOTAL DO CARRINHO:* R$ ${total.toFixed(2)}\n`;
    texto += `\n========================\n`;
    texto += `${textoMorada}\n`;
    texto += `========================\n`;
    texto += `\nAguardando confirmação de pagamento e preparação para o voo! ✈️`;

    // 4. Manda tudo para o WhatsApp!
    // ⚠️ ATENÇÃO: COLOQUE AQUI O SEU NÚMERO VERDADEIRO (COM DDI e DDD, ex: 5511999999999)
    const numeroWhatsAppAyla = String((window.maneCargoCompanyCfg||{}).support_whatsapp||"").replace(/\D/g,""); 
    
    const url = `https://wa.me/${numeroWhatsAppAyla}?text=${encodeURIComponent(texto)}`;
    window.open(url, '_blank');
    
    // (Opcional) Fecha a janela do carrinho após enviar
    if (typeof fecharModalCarrinho === "function") {
        fecharModalCarrinho();
    }
}
window.enviarReciboCicizaNoZap = enviarReciboAylaNoZap;

window.clearSignature = function() {
    document.querySelectorAll('canvas').forEach(c => {
        if (/sign|assinatura/i.test((c.id || '') + ' ' + (c.className || ''))) {
            const ctx = c.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, c.width, c.height);
        }
    });
};


/* MC-NO-AUTOFILL */
function limparCamposLogin() {
  const u = document.getElementById('login-user');
  const p = document.getElementById('login-pass');
  if (u) u.value = '';
  if (p) {
    p.value = '';
    p.type = 'password';
  }
}
window.addEventListener('DOMContentLoaded', () => {
  limparCamposLogin();
  setTimeout(limparCamposLogin, 120);
});
window.addEventListener('pageshow', limparCamposLogin);
