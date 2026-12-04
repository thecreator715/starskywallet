import { ctx } from './ctx.ts';
import * as NM from './nodemon.ts';
import { genesisAddr } from './tokens.ts';
// "Run a node": ask the network's control panel (through the tunnel) to approve a supporting node, then give the person the command.
const $ = (id: string) => document.getElementById(id) as any;
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const H = { 'ngrok-skip-browser-warning': '1' };
let FEE: any = null, NET: any = null, REQ: any = null, timer: any = 0, which: 'main' | 'test' = 'main';
const KEY = 'starsky.runnode';
function base(t: 'main' | 'test'): string {
  const c = (window as any).STARSKY_CONFIG || {};
  let u = String((c[t] || c.main || {}).url || '').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/+$/, '');
  if (t === 'test') u = u.replace(/\/test$/, '');
  else u = u.replace(/\/test$/, '');
  return u + '/panel/' + t;
}
async function api(path: string, body?: any) {
  const r = await fetch(base(which) + path, body ? { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers: H });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || 'The control panel did not answer (' + r.status + ')');
  return j;
}
const msg = (t: string, bad = false) => { const e = $('rn_msg'); if (e) { e.textContent = t; e.style.color = bad ? '#ff6b6b' : ''; } };
export const panelBase = (t: 'main' | 'test' = which) => base(t);
export function shell() {
  return `<div id="rn">${NM.shell()}<div class="grid" style="margin-bottom:1rem"><div class="card c7" id="rn_price"></div><div class="card c5" id="rn_ben"></div></div>
  <div class="card" id="rn_est" style="margin-bottom:1rem"><div class="k">Earnings estimate</div><div class="mut" style="padding:.6rem">Reading the network…</div></div>
  <div class="card" id="rn_req" style="margin-bottom:1rem"></div><div class="card"><div class="k">Request a validator node</div>
  <p class="mut" style="font-size:.85rem;margin:.4rem 0">Every node earns LUMA: light nodes for the time they verify, free partial nodes per transaction. Validator nodes earn per transaction too and also vote in the network's consensus, so they cost a one-time node fee and are approved by the operator. (Phones, laptops and small servers can run a free partial node: see above.) Request to join here, the network operator approves it in the control panel, and then you get one command to run.</p>
  <div class="row" style="gap:.5rem;flex-wrap:wrap"><select id="rn_net" onchange="window.rn.pick()"><option value="main">Mainnet</option><option value="test">Testnet</option></select>
  <select id="rn_role" disabled><option value="api">Supporting node (partial, light)</option></select>
  <input id="rn_name" class="grow" placeholder="Node name (optional, we pick one)"></div>
  <div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.5rem"><input id="rn_host" class="grow" placeholder="Public address (optional, filled in automatically if blank)"><input id="rn_reward" class="grow" value="${esc((() => { try { const a = ctx.account(); return a ? ctx.show(a) : ''; } catch { return ''; } })())}" placeholder="Rewards go to your active wallet (change only if you want another)"></div>
  <label style="display:flex;gap:.5rem;align-items:center;margin-top:.7rem;font-size:.85rem"><input type="checkbox" id="rn_close" checked style="width:auto"> Close any previously running LUMA nodes on that computer first</label>
  <div id="rn_fee" class="card" style="margin-top:.7rem"><div class="mut" style="font-size:.85rem">Loading the node fee…</div></div>
  <div style="margin-top:.7rem"><button class="pri acc" onclick="window.rn.request(this)">Pay and request to join</button> <button onclick="window.rn.check()">Check approval</button></div>
  <div id="rn_msg" class="mut" style="font-size:.85rem;margin-top:.5rem"></div></div>
  <div class="card" id="rn_out" style="margin-top:1rem;display:none"></div></div>`;
}
export function mount() {
  try { REQ = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { REQ = null; }
  if (REQ) { which = REQ.net; if ($('rn_net')) $('rn_net').value = which; if ($('rn_name')) $('rn_name').value = REQ.name || ''; }
  pick(true);
  drawInfo();
  void sample();
  NM.mount();
  clearInterval(timer);
  timer = setInterval(() => { if (!$('rn')) return clearInterval(timer); if (REQ && REQ.status !== 'approved') check(true); }, 15000);
}
export function unmount() { clearInterval(timer); NM.unmount(); }
async function pick(keep = false) {
  which = ($('rn_net') || { value: 'main' }).value;
  NET = null;
  FEE = null; try { FEE = await api('/api/public/node-fee'); } catch {}
  drawFee(); drawInfo(); drawEst();
  try { NET = await api('/api/public/network'); NM.setDefault(NET.wsPort || 6006); drawEst(); msg(NET.allowJoin === false ? 'This network is not accepting new nodes right now.' : 'Connected to the ' + (NET.label || 'LUMA') + ' control panel.'); }
  catch (e: any) { msg('Could not reach the control panel: ' + e.message + '. The operator\'s tunnel may need updating.', true); }
  if (REQ && REQ.net === which) check(true);
}
const PK = 'starsky.runnode.pay';
const money = (n: number) => '$' + Number(n).toLocaleString('en-US');
function drawFee() {
  const e = $('rn_fee'); if (!e) return;
  if (!FEE) { e.innerHTML = '<div class="mut" style="font-size:.85rem">The node fee could not be loaded: the control panel may need updating.</div>'; return; }
  const usdOk = FEE.usdEnabled;
  e.innerHTML = `<div class="k">Node fee: ${money(FEE.usd)}</div>
    <p class="mut" style="font-size:.85rem;margin:.3rem 0">Paid once to the LUMA genesis wallet, in LUMA or in USD. Your wallet signs the payment here, then the request goes in with the payment as proof.</p>
    <div class="row" style="gap:.8rem;flex-wrap:wrap"><label style="display:flex;gap:.4rem;align-items:center"><input type="radio" name="rn_cur" value="LUMA" checked style="width:auto"> Pay <b>${Number(FEE.luma).toLocaleString('en-US', { maximumFractionDigits: 6 })} LUMA</b> <span class="mut">(at ${money(FEE.lumaUsd)} per LUMA)</span></label>
    <label style="display:flex;gap:.4rem;align-items:center;${usdOk ? '' : 'opacity:.5'}"><input type="radio" name="rn_cur" value="USD" ${usdOk ? '' : 'disabled'} style="width:auto"> Pay <b>${Number(FEE.usd).toLocaleString('en-US')} USD</b></label></div>
    <div class="mut" style="font-size:.78rem;margin-top:.3rem">To: <span class="mono">${esc(FEE.genesis)}</span></div>`;
}
async function request(b: HTMLButtonElement) {
  const name = $('rn_name').value.trim() || ('Validator ' + new Date().toISOString().slice(5, 10));
  b.disabled = true;
  try {
    let payTx = '';
    if (FEE && FEE.usd > 0) {
      // a payment already made for this network (for example when the request failed afterwards) is reused, never paid twice
      let pk: any = null; try { pk = JSON.parse(localStorage.getItem(PK) || 'null'); } catch {}
      if (pk && pk.net === which && pk.hash) payTx = pk.hash;
      else {
        if (ctx.netKey() !== which) throw new Error('Switch the wallet to LUMA ' + (which === 'main' ? 'Mainnet' : 'Testnet') + ' (top bar) to pay the fee on that network.');
        if (!ctx.account()) throw new Error('Select a LUMA wallet to pay the node fee.');
        const cur = (document.querySelector('input[name=rn_cur]:checked') as HTMLInputElement | null)?.value || 'LUMA';
        const amount: any = cur === 'USD' ? { currency: 'USD', issuer: ctx.toClassic(FEE.usdIssuer), value: String(FEE.usd) } : String(Math.ceil(FEE.luma * 1e6));
        const tx = { TransactionType: 'Payment', Account: ctx.account(), Destination: ctx.toClassic(FEE.genesis), Amount: amount };
        msg('Sending the ' + money(FEE.usd) + ' payment…');
        const p = await (ctx.xrpl() && ctx.lumaSubmit ? ctx.lumaSubmit(tx) : ctx.submit(tx));
        if (!p.ok || !p.hash) throw new Error('Payment failed: ' + (p.msg || 'rejected') + (cur === 'USD' ? ' (the wallet needs a USD trust line and enough USD)' : ''));
        payTx = p.hash; localStorage.setItem(PK, JSON.stringify({ net: which, hash: payTx }));
        await new Promise(r => setTimeout(r, 5000));
      }
    }
    msg('Sending your request…');
    const r = await api('/api/public/request', { tier: 'validator', label: name, role: 'api', host: $('rn_host').value.trim(), pubkey: '', rewardAddress: $('rn_reward').value.trim(), payTx });
    try { localStorage.removeItem(PK); } catch {}
    REQ = { id: r.id, net: which, name, role: 'api', status: r.status };
    localStorage.setItem(KEY, JSON.stringify(REQ));
    msg(r.status === 'approved' ? 'Approved.' : 'Request sent. Waiting for the operator to approve it in the control panel.');
    render();
  } catch (e: any) { if (/did not go|did not succeed|not enough|already used/.test(String(e.message))) { try { localStorage.removeItem(PK); } catch {} } msg(e.message, true); } finally { b.disabled = false; }
}
async function check(quiet = false) {
  if (!REQ) return quiet || msg('Nothing requested yet.', true);
  try {
    const s = await api('/api/public/node-status?id=' + encodeURIComponent(REQ.id));
    REQ.status = s.status; localStorage.setItem(KEY, JSON.stringify(REQ));
    try { let bal: number | null = null; if (s.address) { const a: any = await ctx.req('account_info', { account: ctx.toClassic(s.address), ledger_index: 'validated' }).catch(() => null); bal = a && a.account_data ? Number(a.account_data.Balance) / 1e6 : 0; } NM.setEarnings({ earned: parseFloat(String(s.earned || '0').replace(/,/g, '')) || 0, txs: s.txs || 0, address: s.address || '', balance: s.balance != null ? s.balance : bal, status: s.status, label: REQ.name }); } catch {}
    if (!NET) NET = await api('/api/public/network');
    quiet || msg(s.status === 'approved' ? 'Approved.' : 'Status: ' + s.status);
    render();
  } catch (e: any) { quiet || msg(e.message, true); }
}
export function buildScript(n: any, name: string, close = true, rep?: { url: string; id: string; key: string }): string {
  const hist = false, nm = 'luma-node-' + String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const peer = (n.host || 'OPERATOR_HOST') + ' ' + n.peerPort, ws = n.wsPort || 6006, rpc = n.rpcPort || 5006;
  const cfg = `[server]\nport_rpc_admin_local\nport_rpc_public\nport_peer\nport_ws_public\n\n[port_rpc_admin_local]\nport = 5005\nip = 127.0.0.1\nadmin = 127.0.0.1\nprotocol = http\n\n[port_rpc_public]\nport = 5006\nip = 0.0.0.0\nprotocol = http\n\n[port_ws_public]\nport = 6006\nip = 0.0.0.0\nprotocol = ws\n\n[port_peer]\nport = 51235\nip = 0.0.0.0\nprotocol = peer\n\n[node_size]\n${hist ? 'huge' : 'medium'}\n\n[node_db]\ntype=NuDB\npath=/var/lib/rippled/db/nudb\n${hist ? '' : 'online_delete=2000\nadvisory_delete=0\n'}\n[database_path]\n/var/lib/rippled/db\n\n[debug_logfile]\n/var/log/rippled/debug.log\n\n[network_id]\n${n.networkId}\n\n[voting]\nreference_fee = ${n.feeDrops}\naccount_reserve = ${n.reserveDrops}\nowner_reserve = ${Math.round(n.reserveDrops / 5)}\n\n[ledger_history]\n${hist ? 'full' : '256'}\n\n[fetch_depth]\n${hist ? 'full' : '256'}\n\n[peer_private]\n0\n\n[validators_file]\n/config/validators.txt\n\n[ips_fixed]\n${peer}\n`;
  return `#!/usr/bin/env bash
set -e
command -v docker >/dev/null || { echo "Install Docker first: https://docker.com"; exit 1; }
docker image inspect "${n.image}" >/dev/null 2>&1 || { echo "Load the node image first:  docker load < luma-node-image.tar  (ask the operator for it)"; exit 1; }
mkdir -p "$HOME/${nm}" && cd "$HOME/${nm}"
cat > rippled.cfg <<'CFG_EOF'
${cfg}CFG_EOF
cat > validators.txt <<'VAL_EOF'
${(n.validators || '').trim()}
VAL_EOF
${close ? `# close previously running LUMA nodes first\nfor c in $(docker ps -aq --filter "name=luma-node-"); do docker rm -f "$c" >/dev/null 2>&1 || true; done\n` : ''}docker rm -f ${nm} 2>/dev/null || true
docker run -d --name ${nm} --restart unless-stopped -e LUMA_JOIN=1 \\
  -p ${n.peerPort}:51235 -p ${ws}:6006 -p ${rpc}:5006 \\
  -v "$PWD/rippled.cfg:/config/rippled.cfg:ro" -v "$PWD/validators.txt:/config/validators.txt:ro" \\
  -v ${nm}-data:/var/lib/rippled "${n.image}"
${rep ? `# status reporter: sends this node's health to your Starsky every 30 s so you can watch it from any phone (no open ports needed)\ndocker rm -f ${nm}-reporter 2>/dev/null || true\ndocker run -d --name ${nm}-reporter --restart unless-stopped --add-host=host.docker.internal:host-gateway curlimages/curl:8.10.1 sh -c 'while true; do R=$(curl -s -m 8 -X POST -H "content-type: application/json" -d "{\\"method\\":\\"server_info\\",\\"params\\":[{}]}" http://host.docker.internal:${rpc} || true); [ -z "$R" ] && R=null; curl -s -m 10 -X POST -H "content-type: application/json" -d "{\\"id\\":\\"${rep.id}\\",\\"key\\":\\"${rep.key}\\",\\"result\\":$R}" ${rep.url} >/dev/null || true; sleep 30; done'\n` : ''}echo "Started. Watch it:  docker logs -f ${nm}"
`;
}
// Fully automatic installer for a free node: installs Docker if needed, downloads the node image from the panel, starts the node and the status reporter in the background (they restart after a reboot), and tells Starsky each step so the page can show progress.
export type InstallOs = 'mac' | 'linux' | 'win';
export function detectOs(): InstallOs { const u = navigator.userAgent + ' ' + (navigator.platform || ''); return /Win/i.test(u) ? 'win' : /Mac/i.test(u) && !/iPhone|iPad/i.test(u) ? 'mac' : 'linux'; }
export const installerFile = (os: InstallOs) => os === 'win' ? 'Start LUMA Node.bat' : os === 'mac' ? 'Start LUMA Node.command' : 'start-luma-node.sh';
export function installer(n: any, name: string, close: boolean, rep: { url: string; id: string; key: string }, os: InstallOs): string {
  const old = buildScript(n, name, close, rep), nm = 'luma-node-' + String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), imgUrl = rep.url.replace('/nodes/report', '/node-image'), cfgM = /cat > rippled\.cfg <<'CFG_EOF'\n([\s\S]*?)CFG_EOF\n/.exec(old), valM = /cat > validators\.txt <<'VAL_EOF'\n([\s\S]*?)VAL_EOF\n/.exec(old);
  const cfg = cfgM ? cfgM[1] : '', val = valM ? valM[1] : '', rpc = n.rpcPort || 5006, ws = n.wsPort || 6006;
  if (os === 'win') {
    const q = (t: string) => t.replace(/'/g, "''");
    const ps = `$ErrorActionPreference = 'Continue'
$ID='${rep.id}'; $KEY='${rep.key}'; $REP='${rep.url}'; $IMG='${n.image}'; $NM='${nm}'; $DL='${imgUrl}'
function Stage($s,$m){ try { Invoke-RestMethod -Method Post -Uri $REP -ContentType 'application/json' -Body (@{id=$ID;key=$KEY;stage=$s;msg=$m}|ConvertTo-Json) -TimeoutSec 10 | Out-Null } catch {} }
function Die($m){ Stage 'failed' $m; Write-Host $m -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
Write-Host '== LUMA free node: automatic setup' -ForegroundColor Cyan
Stage 'started' 'Installer started on Windows'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Stage 'docker-install' 'Installing Docker Desktop (this can take several minutes)'
  if (Get-Command winget -ErrorAction SilentlyContinue) { winget install -e --id Docker.DockerDesktop --accept-source-agreements --accept-package-agreements } else { Die 'Install Docker Desktop from docker.com, restart this file and it will continue.' }
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ';C:\\Program Files\\Docker\\Docker\\resources\\bin'
}
$docker = Get-Command docker -ErrorAction SilentlyContinue; if (-not $docker) { Die 'Docker was installed but needs a restart of Windows. Restart, then open this file again.' }
docker info *> $null; if ($LASTEXITCODE -ne 0) { Stage 'docker-start' 'Starting Docker Desktop'; $dd = 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe'; if (Test-Path $dd) { Start-Process $dd } }
for ($i=0; $i -lt 90; $i++) { docker info *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 5 }
docker info *> $null; if ($LASTEXITCODE -ne 0) { Die 'Docker did not start. Open Docker Desktop once (accept its terms), then run this file again.' }
Stage 'docker-ready' 'Docker is running'
docker image inspect $IMG *> $null
if ($LASTEXITCODE -ne 0) {
  Stage 'image-download' 'Downloading the node image'
  $gz = Join-Path $env:TEMP 'luma-node-image.tar.gz'; $ok = $false
  for ($i=0; $i -lt 80 -and -not $ok; $i++) { curl.exe -fL -C - --retry 3 -o $gz $DL 2>$null; if ($LASTEXITCODE -eq 0) { $ok = $true } else { Start-Sleep 15 } }
  if (-not $ok) { Die 'Could not download the node image. Check your internet and run this file again.' }
  Stage 'image-load' 'Loading the node image into Docker'
  $tar = Join-Path $env:TEMP 'luma-node-image.tar'; $in = [IO.File]::OpenRead($gz); $gs = New-Object IO.Compression.GZipStream($in, [IO.Compression.CompressionMode]::Decompress); $out = [IO.File]::Create($tar); $gs.CopyTo($out); $out.Close(); $gs.Close(); $in.Close()
  docker load -i $tar; Remove-Item $gz,$tar -Force -ErrorAction SilentlyContinue
  docker image inspect $IMG *> $null; if ($LASTEXITCODE -ne 0) { Die 'The node image did not load. Run this file again.' }
}
$dir = Join-Path $env:USERPROFILE $NM; New-Item -ItemType Directory -Force -Path $dir | Out-Null; Set-Location $dir
@'
${cfg}'@ | Set-Content -Encoding ascii rippled.cfg
@'
${val}'@ | Set-Content -Encoding ascii validators.txt
${close ? `docker ps -aq --filter "name=luma-node-" | ForEach-Object { docker rm -f $_ *> $null }\n` : ''}docker rm -f $NM *> $null
Stage 'node-start' 'Starting the node'
docker run -d --name $NM --restart unless-stopped -e LUMA_JOIN=1 -p ${n.peerPort}:51235 -p ${ws}:6006 -p ${rpc}:5006 -v "$PWD/rippled.cfg:/config/rippled.cfg:ro" -v "$PWD/validators.txt:/config/validators.txt:ro" -v "$NM-data:/var/lib/rippled" $IMG
if ($LASTEXITCODE -ne 0) { Die 'The node did not start. Is something else using ports ${n.peerPort}, ${ws} or ${rpc}?' }
docker rm -f "$NM-reporter" *> $null
$loop = 'while true; do R=$(curl -s -m 8 -X POST -H "content-type: application/json" -d ''{"method":"server_info","params":[{}]}'' http://host.docker.internal:${rpc} || true); [ -z "$R" ] && R=null; curl -s -m 10 -X POST -H "content-type: application/json" -d "{\\"id\\":\\"${rep.id}\\",\\"key\\":\\"${rep.key}\\",\\"result\\":$R}" ${rep.url} >/dev/null || true; sleep 30; done'
docker run -d --name "$NM-reporter" --restart unless-stopped --add-host=host.docker.internal:host-gateway curlimages/curl:8.10.1 sh -c $loop
Stage 'running' 'Node and status reporter are running in the background'
Write-Host 'Done. The node runs in the background and restarts with Windows. You can close this window and watch it in Starsky > Run a node > My nodes.' -ForegroundColor Green
Read-Host 'Press Enter to close'`;
    void q;
    return `@echo off\r\ntitle LUMA free node setup\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "$t=Get-Content -Raw -LiteralPath '%~f0'; Invoke-Expression $t.Substring($t.LastIndexOf('#'+'PS1'+'#')+5)"\r\nexit /b\r\n#PS1#\r\n` + ps.replace(/\r?\n/g, '\r\n');
  }
  const body = old.slice(old.indexOf('mkdir -p'));
  return `#!/usr/bin/env bash
# LUMA free node: automatic setup. Installs Docker if needed, downloads the node image, starts the node and the status reporter in the background.
set -u
ID='${rep.id}'; KEY='${rep.key}'; REP='${rep.url}'; DL='${imgUrl}'
stage() { curl -fsS -m 10 -X POST -H 'content-type: application/json' -d "{\\"id\\":\\"$ID\\",\\"key\\":\\"$KEY\\",\\"stage\\":\\"$1\\",\\"msg\\":\\"$2\\"}" "$REP" >/dev/null 2>&1 || true; }
die() { stage failed "$1"; echo; echo "$1"; echo; exit 1; }
say() { echo; echo "== $*"; }
OS=$(uname -s); SUDO=""; [ "$(id -u)" != "0" ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"
stage started "Installer started on $OS $(uname -m)"
say "LUMA free node: automatic setup"
if ! command -v docker >/dev/null 2>&1; then
  stage docker-install "Installing Docker"; say "Installing Docker (this can take a few minutes)"
  if [ "$OS" = "Darwin" ]; then
    if command -v brew >/dev/null 2>&1; then brew install --cask docker || die "Docker could not be installed. Install Docker Desktop from docker.com, then open this file again."; else die "Install Docker Desktop from docker.com (it is free), then open this file again. It continues by itself."; fi
  else
    curl -fsSL https://get.docker.com | $SUDO sh || die "Docker could not be installed automatically. See docker.com/engine/install, then run this file again."
    $SUDO systemctl enable --now docker >/dev/null 2>&1 || true; [ -n "$SUDO" ] && $SUDO usermod -aG docker "$USER" >/dev/null 2>&1 || true
  fi
fi
D="docker"; if ! docker info >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then stage docker-start "Starting Docker Desktop"; open -a Docker >/dev/null 2>&1 || true; fi
  for i in $(seq 1 90); do docker info >/dev/null 2>&1 && break; [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1 && { D="$SUDO docker"; break; }; sleep 5; done
fi
$D info >/dev/null 2>&1 || die "Docker is not running. Open Docker Desktop once (accept its terms), then open this file again."
if [ "$D" != "docker" ]; then docker() { $SUDO docker "$@"; }; fi
stage docker-ready "Docker is running"
if ! docker image inspect "${n.image}" >/dev/null 2>&1; then
  stage image-download "Downloading the node image"; say "Downloading the node image (one time, a few hundred MB)"
  F="$(mktemp -d)/luma-node-image.tar.gz"; ok=0
  for i in $(seq 1 80); do curl -fL -C - --retry 3 -o "$F" "$DL" && { ok=1; break; }; echo "The server is still preparing the image, trying again in 15 s..."; sleep 15; done
  [ "$ok" = "1" ] || die "Could not download the node image. Check your internet and open this file again."
  stage image-load "Loading the node image into Docker"; say "Loading the node image"
  gunzip -c "$F" | docker load || die "The node image did not load. Open this file again."; rm -f "$F"
  docker image inspect "${n.image}" >/dev/null 2>&1 || die "The node image did not load. Open this file again."
fi
A=$(docker image inspect --format '{{.Architecture}}' "${n.image}" 2>/dev/null || echo ""); M=$(uname -m); case "$M" in x86_64|amd64) M=amd64;; arm64|aarch64) M=arm64;; esac
if [ -n "$A" ] && [ "$A" != "$M" ]; then stage warn "Image is $A, this computer is $M: it may run slowly or not at all"; fi
stage node-start "Starting the node"; say "Starting the node"
${body.replace(/echo "Started\. Watch it:[^\n]*\n?$/, '')}
docker ps --format '{{.Names}}' | grep -q "^${nm}$" || die "The node did not start. Is something else using ports ${n.peerPort}, ${ws} or ${rpc}?"
if [ "$OS" = "Darwin" ]; then osascript -e 'tell application "System Events" to make login item at end with properties {path:"/Applications/Docker.app", hidden:true}' >/dev/null 2>&1 || true; fi
stage running "Node and status reporter are running in the background"
say "Done. The node runs in the background and restarts after a reboot."
echo "You can close this window. Watch it in Starsky > Run a node > My nodes."
`;
}
function render() {
  const o = $('rn_out'); if (!o || !REQ) return;
  o.style.display = 'block';
  if (REQ.status !== 'approved') {
    o.innerHTML = `<div class="k">Your request</div><p style="margin:.4rem 0"><b>${esc(REQ.name)}</b> · ${esc(REQ.role)} · ${esc(REQ.net)}</p><p class="mut">Status: <b>${esc(REQ.status)}</b>. This page checks again by itself. Once the operator approves it, your command appears here.</p>`;
    return;
  }
  if (!NET) { o.innerHTML = '<p class="mut">Loading network details…</p>'; return; }
  const sh = buildScript(NET, REQ.name, ((($('rn_close') || {}) as any).checked) !== false); (window as any)._rnsh = sh;
  o.innerHTML = `<div class="k">Approved: run this on the computer that will host the node</div>
  <p class="mut" style="font-size:.85rem;margin:.4rem 0">Paste into a terminal (Mac, Linux, or WSL). It writes the config and starts the node in Docker. First time only, load the node image the operator gives you: <code>docker load &lt; luma-node-image.tar</code>.</p>
  <pre style="white-space:pre-wrap;word-break:break-all;max-height:18rem;overflow:auto;font-size:.72rem">${esc(sh)}</pre>
  <button class="pri acc" onclick="window.rn.copy()">Copy command</button> <button onclick="window.rn.download()">Download file</button>
  <p class="mut" style="font-size:.85rem;margin-top:.5rem">When <code>docker logs</code> shows it is synced (state full), your node is live at ws://localhost:${esc(NET.wsPort || 6006)}.</p>`;
}
(window as any).rn = {
  pick, request, check,
  copy: () => navigator.clipboard.writeText((window as any)._rnsh).then(() => msg('Copied.')),
  download: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([(window as any)._rnsh], { type: 'text/plain' })); a.download = 'start-luma-node.command'; a.click(); },
};

// ---- pricing, benefits, earnings estimate, requirements ----
let SAMP: { txDay: number; txLedger: number; close: number } | null = null, TXD = 0;
async function sample() {
  try {
    const top: any = await ctx.req('ledger', { ledger_index: 'validated', transactions: true });
    const seq = Number(top.ledger.ledger_index), n = 12, got: any[] = [top.ledger];
    for (let i = 1; i < n; i++) { try { const r: any = await ctx.req('ledger', { ledger_index: seq - i * 5, transactions: true }); got.push(r.ledger); } catch {} }
    const secs = (a: any) => Number(a.close_time) || 0;
    const sorted = got.sort((a, b) => Number(b.ledger_index) - Number(a.ledger_index));
    const span = secs(sorted[0]) - secs(sorted[sorted.length - 1]), ledgers = Number(sorted[0].ledger_index) - Number(sorted[sorted.length - 1].ledger_index);
    const close = span > 0 && ledgers > 0 ? span / ledgers : 4;
    const txLedger = sorted.reduce((t, l) => t + (l.transactions || []).length, 0) / sorted.length;
    SAMP = { close, txLedger, txDay: (86400 / close) * txLedger };
    if (!TXD) TXD = Math.round(SAMP.txDay);
  } catch { SAMP = { close: 4, txLedger: 0, txDay: 0 }; }
  drawEst();
}
const fm = (n: number, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
function drawInfo() {
  const p = $('rn_price'), b = $('rn_ben'), q = $('rn_req');
  if (p) p.innerHTML = `<div class="k">Pricing</div><div class="big2" style="font-size:2rem;font-weight:800;margin:.2rem 0">$10,000 <small class="mut" style="font-size:.9rem">one-time, per validator node</small></div>
    <p class="mut" style="font-size:.85rem;margin:.3rem 0">Paid once to the LUMA genesis wallet. You pay it with LUMA or any other token the network accepts from the genesis wallet's own tokens, at its live price. Your wallet signs the payment right here and the request goes in with the payment as proof. After that there is nothing more to pay to keep the node running.</p>
    <div class="dxkv"><span class="mut">Pay with</span><b>LUMA or USD (genesis tokens)</b></div><div class="dxkv"><span class="mut">Paid to</span><span class="mono" style="font-size:.74rem">${esc(FEE ? FEE.genesis : (() => { try { const g = genesisAddr(); return g ? ctx.showL(g) : 'the LUMA genesis wallet'; } catch { return 'the LUMA genesis wallet'; } })())}</span></div>`;
  if (b) b.innerHTML = `<div class="k">What you get</div><ul style="margin:.3rem 0;padding-left:1.1rem;font-size:.86rem;line-height:1.6">
    <li>A reward for every transaction your node processes, paid in LUMA straight to your wallet</li><li>Your own private, fast RPC and WebSocket for your apps and bots</li><li>Your node helps keep the LUMA network online and decentralised</li><li>A listed supporting node on the network</li><li>Earnings you can watch live in the control panel</li></ul>`;
  if (q) q.innerHTML = `<div class="k">System requirements</div><div class="pgrid" style="margin-top:.4rem">
    <div class="tile kvt"><div class="k">Minimum</div><div class="mut" style="font-size:.84rem;line-height:1.6">4 CPU cores<br>16 GB RAM<br>200 GB SSD or NVMe<br>50 Mbps connection, always on</div></div>
    <div class="tile kvt"><div class="k">Recommended</div><div class="mut" style="font-size:.84rem;line-height:1.6">8 CPU cores<br>32 GB RAM<br>1 TB NVMe<br>200 Mbps or better, static IP</div></div>
    <div class="tile kvt"><div class="k">Software and network</div><div class="mut" style="font-size:.84rem;line-height:1.6">Mac, Linux or Windows with WSL<br>Docker installed<br>Ports 51235, 6006 and 5006 open<br>Reachable public address</div></div>
    <div class="tile kvt"><div class="k">Uptime: 24/7</div><div class="mut" style="font-size:.84rem;line-height:1.6">Rewards are paid only for the ledgers your node actually has. Keep it on around the clock for 100% uptime: stable power, a wired connection and the restart-on-boot setting the command already includes.</div></div></div>`;
}
function drawEst() {
  const e = $('rn_est'); if (!e) return;
  const per = Number((NET && NET.reward && NET.reward.perTx) ?? 1), on = NET && NET.reward ? NET.reward.enabled !== false : true;
  const px = Number((FEE && FEE.lumaUsd) || (NET && NET.lumaUsd) || 255), fee = Number((FEE && FEE.usd) || 10000);
  const base = SAMP ? SAMP.txDay : 0, tx = TXD || Math.round(base);
  const row = (label: string, days: number) => { const l = tx * per * days * (on ? 1 : 0); return `<tr><td>${label}</td><td class="r"><b>${fm(l, 0)} LUMA</b></td><td class="r">${l * px >= 1 ? '$' + fm(l * px, 0) : '$' + fm(l * px, 2)}</td></tr>`; };
  const day = tx * per * px, pay = day > 0 && on ? fee / day : 0;
  e.innerHTML = `<div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div class="k" style="margin:0">Earnings estimate for a node that is online 24/7</div>
    <label class="mut" style="font-size:.82rem">Transactions per day <input id="rn_tx" inputmode="numeric" value="${tx}" style="width:8rem" onchange="window.rn.tx(this.value)"></label></div>
    <div class="pgrid" style="margin:.6rem 0"><div class="tile kvt"><div class="k">Network right now</div><div class="big2">${SAMP ? fm(SAMP.txDay, 0) : '…'}</div><div class="mut" style="font-size:.78rem">transactions per day${SAMP ? ` · ${fm(SAMP.txLedger, 1)} per ledger · ${fm(SAMP.close, 1)} s ledgers` : ''}</div></div>
    <div class="tile kvt"><div class="k">Reward per transaction</div><div class="big2">${on ? fm(per, 6) : '0'} LUMA</div><div class="mut" style="font-size:.78rem">at $${fm(px)} per LUMA${on ? '' : ' · rewards are switched off by the operator right now'}</div></div>
    <div class="tile kvt"><div class="k">Pays back in</div><div class="big2">${pay ? (pay < 1000 ? fm(pay, 0) + ' days' : fm(pay / 365, 1) + ' years') : '–'}</div><div class="mut" style="font-size:.78rem">of the $${fm(fee, 0)} node price</div></div></div>
    <table class="dxt"><thead><tr><th>Period</th><th class="r">You earn</th><th class="r">Worth</th></tr></thead><tbody>${row('Daily', 1)}${row('Weekly', 7)}${row('Monthly', 30)}${row('Yearly', 365)}</tbody></table>
    <p class="mut" style="font-size:.78rem;margin:.6rem 0 0">Estimate from today's transaction volume: every transaction in a ledger your node holds earns the reward above. Real earnings move with network activity, the LUMA price, and your uptime (each hour offline earns nothing for those ledgers). Change the transactions per day to test busier or quieter days.</p>`;
}
Object.assign((window as any).rn, { tx(v: string) { TXD = Math.max(0, Math.round(Number(v) || 0)); drawEst(); } });
