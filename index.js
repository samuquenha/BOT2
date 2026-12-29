// Bot de WhatsApp com painel. Instale: npm install @whiskeysockets/baileys pino
// Rode: node index.js  e abra a porta 3000 no navegador
const fs = require('fs');
const http = require('http');
const pino = require('pino');

const DB = 'dados.json';
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : { users: {}, bans: [] };
const save = () => fs.writeFileSync(DB, JSON.stringify(db));

let B, sock, ligado = false, status = 'Desligado', codigo = '';
const velha = {}, vd = {};

const num = j => '@' + j.split('@')[0];
const user = (g, j) => (db.users[g + j] ||= { moedas: 100, adv: 0, mute: 0, usos: {} });
const say = (chat, text, mentions = []) => sock.sendMessage(chat, { text, mentions });

async function foto(chat, jid, caption) {
  try {
    const url = await sock.profilePictureUrl(jid, 'image');
    await sock.sendMessage(chat, { image: { url }, caption, mentions: [jid] });
  } catch { await say(chat, caption, [jid]); }
}

async function ehAdmin(chat, jid) {
  const meta = await sock.groupMetadata(chat);
  return meta.participants.some(p => p.admin &&
    [p.id, p.lid, p.phoneNumber].filter(Boolean).map(B.jidNormalizedUser).includes(jid));
}

async function banir(chat, jid, dias) {
  await sock.groupParticipantsUpdate(chat, [jid], 'remove');
  db.bans = db.bans.filter(b => !(b.chat === chat && b.jid === jid));
  db.bans.push({ chat, jid, ate: dias ? Date.now() + dias * 864e5 : 0 }); // 0 = permanente
  save();
  await say(chat, `🔨 ${num(jid)} banido ${dias ? `por ${dias} dia(s)` : 'permanentemente'}.`, [jid]);
}

setInterval(async () => {
  if (!ligado || status !== 'Conectado') return;
  for (const b of db.bans.filter(b => b.ate && b.ate < Date.now())) {
    db.bans = db.bans.filter(x => x !== b); save();
    try {
      await sock.groupParticipantsUpdate(b.chat, [b.jid], 'add');
      await say(b.chat, `Acabou o ban de ${num(b.jid)}. Se não voltou, um admin precisa mandar o convite.`, [b.jid]);
    } catch (e) { console.log(e.message); }
  }
}, 30000);

const MENU = `*Comandos*
.help  .perfil (@alguém)
.adv @alguém motivo (admin)
.mute @alguém 10m (admin)
.unmute @alguém (admin)
.ban @alguém 2 | inf (admin)
.unban @alguém (admin)
.add @alguém 50 (admin)
.pagar @alguém 50
.games
.spotify link`;

async function tratar(m) {
  const chat = m.key.remoteJid;
  if (!m.message || !chat.endsWith('@g.us')) return;
  const eu = B.jidNormalizedUser(sock.user.id);
  const de = m.key.fromMe ? eu : B.jidNormalizedUser(m.key.participant);
  const u = user(chat, de);
  if (u.mute > Date.now() && !m.key.fromMe) return sock.sendMessage(chat, { delete: m.key });

  const texto = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
  const ctx = m.message.extendedTextMessage?.contextInfo;
  const alvoBruto = ctx?.mentionedJid?.[0] || ctx?.participant; // marcar ou responder
  const alvo = alvoBruto && B.jidNormalizedUser(alvoBruto);

  // quem desafiou está escrevendo a pergunta/desafio
  const d = vd[chat];
  if (d?.tipo && d.de === de && texto && !texto.startsWith('.')) {
    delete vd[chat];
    return say(chat, `🎯 ${d.tipo} para ${num(d.para)}:\n${texto}`, [d.para]);
  }
  if (!texto.startsWith('.')) return;

  const [cmdBruto, ...args] = texto.slice(1).split(/\s+/);
  const cmd = cmdBruto.toLowerCase().replace(/^adv[123]$/, 'adv');
  const resto = args.filter(a => !a.startsWith('@'));
  const soAdmin = ['adv', 'mute', 'unmute', 'ban', 'unban', 'add'];
  if (soAdmin.includes(cmd)) {
    if (!m.key.fromMe && !(await ehAdmin(chat, de))) return say(chat, 'Só admin pode usar esse comando.');
    if (!alvo) return say(chat, 'Marque a pessoa ou responda a mensagem dela.');
  }
  u.usos[cmd] = (u.usos[cmd] || 0) + 1; save();
  const a = alvo && user(chat, alvo);

  switch (cmd) {
    case 'help': return foto(chat, de, MENU);
    case 'perfil': {
      const j = alvo || de, p = user(chat, j);
      const usos = Object.entries(p.usos).map(([c, n]) => `.${c}: ${n}`).join('\n') || 'nenhum';
      return foto(chat, j, `👤 ${num(j)}\n🪙 ${p.moedas}\n⚠️ Advertências: ${p.adv}/3\n🔇 ${p.mute > Date.now() ? 'Mutado' : 'Liberado'}\n\nComandos usados:\n${usos}`);
    }
    case 'adv': {
      a.adv++; save();
      await say(chat, `⚠️ ${num(alvo)} advertência ${a.adv}/3\nMotivo: ${resto.join(' ') || 'não informado'}`, [alvo]);
      if (a.adv >= 3) { a.adv = 0; await banir(chat, alvo, 1); }
      return;
    }
    case 'mute': {
      const t = /^(\d+)([smhd])$/.exec(resto[0] || '');
      if (!t) return say(chat, 'Use assim: .mute @alguém 10m (s, m, h ou d)');
      a.mute = Date.now() + t[1] * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[t[2]]; save();
      return say(chat, `🔇 ${num(alvo)} mutado por ${t[0]}.`, [alvo]);
    }
    case 'unmute': a.mute = 0; save(); return say(chat, '🔊 Liberado.');
    case 'ban': {
      const v = resto[0];
      if (v !== 'inf' && !(Number(v) > 0)) return say(chat, 'Use: .ban @alguém 2 ou .ban @alguém inf');
      return banir(chat, alvo, v === 'inf' ? 0 : Number(v));
    }
    case 'unban':
      db.bans = db.bans.filter(b => !(b.chat === chat && b.jid === alvo)); save();
      return say(chat, 'Ban removido. Adicione a pessoa de novo.');
    case 'add': case 'pagar': {
      const q = Number(resto[0]);
      if (!alvo || !Number.isInteger(q) || q <= 0) return say(chat, `Use: .${cmd} @alguém 50`);
      if (cmd === 'pagar') {
        if (alvo === de || u.moedas < q) return say(chat, 'Não dá pra fazer esse pagamento.');
        u.moedas -= q;
      }
      a.moedas += q; save();
      return say(chat, `🪙 ${num(alvo)} recebeu ${q}. Saldo: ${a.moedas}`, [alvo]);
    }
    case 'games':
      return say(chat, '🎮 Jogos\n1) .ppt pedra | papel | tesoura\n2) .velha @alguém (jogue com .j 1 a 9)\n3) .vd @alguém (responda .vdd ou .dsf)');
    case 'ppt': {
      const op = ['pedra', 'papel', 'tesoura'], eu_ = op.indexOf(resto[0]?.toLowerCase());
      if (eu_ < 0) return say(chat, 'Use: .ppt pedra');
      const bot = Math.floor(Math.random() * 3), r = (eu_ - bot + 3) % 3;
      if (r === 1) u.moedas += 10;
      save();
      return say(chat, `Eu joguei ${op[bot]}. ${['Empate!', 'Você ganhou 10 🪙', 'Eu ganhei!'][r]}`);
    }
    case 'velha':
      if (!alvo || alvo === de) return say(chat, 'Marque outra pessoa.');
      velha[chat] = { p: [de, alvo], v: 0, t: [...'123456789'] };
      return say(chat, `Jogo da velha! ${num(de)} começa (❌). Use .j 5\n1 2 3\n4 5 6\n7 8 9`, [de]);
    case 'j': {
      const g = velha[chat], i = Number(resto[0]) - 1;
      if (!g || g.p[g.v] !== de || !/^[1-9]$/.test(g.t[i])) return say(chat, 'Jogada inválida ou não é sua vez.');
      const s = g.v ? '⭕' : '❌';
      g.t[i] = s;
      const tab = [0, 3, 6].map(k => g.t.slice(k, k + 3).join(' | ')).join('\n');
      const ganhou = ['012', '345', '678', '036', '147', '258', '048', '246'].some(l => [...l].every(k => g.t[k] === s));
      if (ganhou) { delete velha[chat]; u.moedas += 25; save(); return say(chat, `${tab}\n🏆 ${num(de)} venceu (+25 🪙)`, [de]); }
      if (g.t.every(c => c === '❌' || c === '⭕')) { delete velha[chat]; return say(chat, `${tab}\nVelha!`); }
      g.v ^= 1;
      return say(chat, `${tab}\nVez de ${num(g.p[g.v])}`, [g.p[g.v]]);
    }
    case 'vd':
      if (!alvo || alvo === de) return say(chat, 'Marque outra pessoa.');
      vd[chat] = { de, para: alvo };
      return say(chat, `${num(alvo)}, verdade (.vdd) ou desafio (.dsf)?`, [alvo]);
    case 'vdd': case 'dsf':
      if (vd[chat]?.para !== de) return;
      vd[chat].tipo = cmd === 'vdd' ? 'Verdade' : 'Desafio';
      return say(chat, `${num(vd[chat].de)}, escreva agora ${cmd === 'vdd' ? 'a pergunta' : 'o desafio'}.`, [vd[chat].de]);
    case 'spotify': {
      const link = resto[0] || '';
      if (!link.startsWith('https://open.spotify.com/')) return say(chat, 'Use: .spotify link-do-spotify');
      const info = await (await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(link))).json();
      return sock.sendMessage(chat, { image: { url: info.thumbnail_url }, caption: `🎵 ${info.title}\n${link}` });
    }
  }
}

async function ligar() {
  ligado = true; status = 'Conectando'; codigo = '';
  B = await import('@whiskeysockets/baileys');
  const { state, saveCreds } = await B.useMultiFileAuthState('sessao');
  const { version } = await B.fetchLatestBaileysVersion();
  const make = B.makeWASocket || B.default;
  sock = make({ version, auth: state, logger: pino({ level: 'silent' }) });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) await tratar(m).catch(e => console.log(e.message));
  });
  sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
    if (action !== 'add') return;
    for (const p of participants) {
      const ids = [p.id || p, p.lid, p.phoneNumber].filter(Boolean).map(B.jidNormalizedUser);
      const ban = db.bans.find(b => b.chat === id && ids.includes(b.jid) && (!b.ate || b.ate > Date.now()));
      if (ban) await sock.groupParticipantsUpdate(id, [p.id || p], 'remove').catch(() => {});
    }
  });
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) status = 'Esperando pareamento';
    if (connection === 'open') { status = 'Conectado'; codigo = ''; }
    if (connection === 'close') {
      const saiu = lastDisconnect?.error?.output?.statusCode === B.DisconnectReason.loggedOut;
      status = 'Desligado';
      if (saiu) { fs.rmSync('sessao', { recursive: true, force: true }); ligado = false; }
      else if (ligado) setTimeout(ligar, 3000);
    }
  });
}

const pagina = () => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Meu Bot</title><style>
body{font-family:system-ui;background:#10302b;color:#f3fff9;max-width:420px;margin:auto;padding:24px}
input,button{width:100%;box-sizing:border-box;padding:14px;margin:6px 0;border-radius:10px;border:0;font-size:16px}
button{background:#ffc93c;color:#222;font-weight:700}output{display:block;font-size:32px;letter-spacing:4px;text-align:center}
</style><h1>🤖 Meu Bot</h1><p>Estado: <b>${status}</b></p><output>${codigo}</output>
<form method="post" action="/ligar"><button>Ligar bot</button></form>
<form method="post" action="/parear"><input name="n" inputmode="numeric" placeholder="Número com 55 e DDD" required><button>Gerar código</button></form>
<form method="post" action="/desligar"><button>Desligar bot</button></form>
<form><button>Atualizar</button></form>`;

http.createServer((req, res) => {
  let corpo = '';
  req.on('data', c => corpo += c);
  req.on('end', async () => {
    try {
      if (req.method === 'POST') {
        if (req.url === '/ligar' && !ligado) await ligar();
        if (req.url === '/desligar') { ligado = false; sock?.end(); status = 'Desligado'; }
        if (req.url === '/parear' && sock && ligado && !sock.authState.creds.registered)
          codigo = await sock.requestPairingCode(new URLSearchParams(corpo).get('n').replace(/\D/g, ''));
        res.writeHead(303, { Location: './' });
        return res.end();
      }
    } catch (e) { status = 'Erro: tente de novo'; console.log(e.message); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pagina());
  });
}).listen(3000, () => console.log('Painel na porta 3000'));
