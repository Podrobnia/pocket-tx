'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const origin = 'https://pocket-tx.invalid';
const cookieName = 'pocket_tx_session';
const cookieURL = origin + '/api/account/';
const appRoot = path.resolve(__dirname, '..');
app.setName('POCKET TX');
const profile = path.resolve(process.env.POCKET_TX_PROFILE_DIR || path.join(app.getPath('appData'), 'POCKET TX'));
app.setPath('userData', profile);
let mainWindow;
let server;

function accountDirectory() {
  if (process.env.POCKET_TX_DATA_DIR) return path.resolve(process.env.POCKET_TX_DATA_DIR);
  const database = directory => path.join(directory, 'accounts.sqlite');
  const savedLocation = path.join(profile, 'account-location.json');
  if (fs.existsSync(savedLocation)) {
    const directory = JSON.parse(fs.readFileSync(savedLocation, 'utf8')).directory;
    if (!fs.existsSync(database(directory))) throw new Error('Your saved account database could not be found at ' + directory);
    return directory;
  }
  const defaultDirectory = path.join(profile, 'accounts');
  if (fs.existsSync(database(defaultDirectory))) return defaultDirectory;
  // On the development PC, keep the same sign-in and encrypted records in both editions.
  const projects = [
    path.resolve(path.dirname(process.execPath), '..', '..'),
    path.join(app.getPath('documents'), 'ChatGPT', 'POCKET TX')
  ];
  for (const project of projects) {
    const directory = path.join(project, '.private-data');
    if (fs.existsSync(path.join(project, 'server.mjs')) && fs.existsSync(database(directory))) {
      fs.mkdirSync(profile, {recursive:true});
      const temporaryLocation = savedLocation + '.tmp';
      fs.writeFileSync(temporaryLocation, JSON.stringify({directory}));
      fs.renameSync(temporaryLocation, savedLocation);
      return directory;
    }
  }
  return defaultDirectory;
}

function sameOrigin(value) {
  try { return new URL(value).origin === origin; } catch { return false; }
}

// Keep the backend's HttpOnly session cookie in Chromium's persistent cookie store.
// Responses supplied by a protocol handler do not go through an HTTP cookie exchange.
async function updateSessionCookie(cookies, header) {
  if (!header.startsWith(cookieName + '=')) return;
  const value = header.slice(cookieName.length + 1).split(';')[0];
  const maxAge = /;\s*Max-Age=(\d+)/i.exec(header);
  if (!value || maxAge?.[1] === '0') {
    await cookies.remove(cookieURL, cookieName);
  } else {
    await cookies.set({url:cookieURL, name:cookieName, value, path:'/api/account',
      httpOnly:true, secure:true, sameSite:'strict', expirationDate:Date.now() / 1000 + Number(maxAge[1])});
  }
  await cookies.flushStore();
}

async function requestApplication(request, socketPath, cookies) {
  const url = new URL(request.url);
  const account = url.pathname === '/api/account' || url.pathname.startsWith('/api/account/');
  const headers = {};
  for (const name of ['accept', 'content-type', 'origin', 'sec-fetch-site', 'x-pocket-account']) {
    if (request.headers.has(name)) headers[name] = request.headers.get(name);
  }
  if (account) {
    const referer = request.referrer || request.headers.get('referer');
    if (headers['sec-fetch-site'] === 'cross-site' || (headers.origin && !sameOrigin(headers.origin))
        || !(sameOrigin(referer) || sameOrigin(headers.origin))) {
      return new Response('Forbidden', {status:403});
    }
    if (!headers.origin && request.method !== 'GET') headers.origin = origin;
    const [cookie] = await cookies.get({url:cookieURL, name:cookieName});
    if (cookie) headers.cookie = cookieName + '=' + cookie.value;
  }
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
  if (body) headers['content-length'] = String(body.length);
  const upstream = await new Promise((resolve, reject) => {
    const outgoing = http.request({socketPath, path:url.pathname + url.search, method:request.method,
      headers, agent:false, signal:request.signal}, resolve);
    outgoing.on('error', reject);
    outgoing.end(body);
  });
  const chunks = [];
  for await (const chunk of upstream) chunks.push(chunk);
  if (account) {
    for (const header of upstream.headers['set-cookie'] || []) await updateSessionCookie(cookies, header);
  }
  const responseHeaders = new Headers();
  for (const name of ['content-type', 'cache-control', 'x-content-type-options', 'cross-origin-resource-policy', 'allow']) {
    if (upstream.headers[name]) responseHeaders.set(name, upstream.headers[name]);
  }
  return new Response(request.method === 'HEAD' || [204, 205, 304].includes(upstream.statusCode) ? null : Buffer.concat(chunks),
    {status:upstream.statusCode, headers:responseHeaders});
}

function openExternal(url) {
  try {
    const target = new URL(url);
    if (target.protocol === 'https:' && target.origin !== origin && !target.username && !target.password) {
      shell.openExternal(target.href).catch(() => {});
    }
  } catch { /* An invalid URL cannot be opened. */ }
}

// Chromium geolocation in packaged Electron requires a remote provider.
// Ask the user first, then use the Windows location service on this PC.
function installLocationBridge(win) {
  const contents = win.webContents;
  const trusted = event => !contents.isDestroyed() && event.sender === contents &&
    event.senderFrame === contents.mainFrame && sameOrigin(event.senderFrame.url);
  let watch;
  function stop() {
    const previous = watch;
    watch = null;
    previous?.child?.kill();
  }
  contents.on('did-start-navigation', ({isSameDocument, isMainFrame}) => {
    if (isMainFrame && !isSameDocument) stop();
  });
  contents.on('render-process-gone', stop);
  contents.on('destroyed', stop);
  ipcMain.on('location:stop', (event, id) => {
    if (trusted(event) && watch?.id === id) stop();
  });
  ipcMain.on('location:start', async (event, id, bg) => {
    if (!trusted(event) || !Number.isSafeInteger(id) || watch) return;
    const request = watch = {id};
    function respond(data) {
      if (request !== watch) return;
      if (trusted(event)) contents.send('location:fix', id, data);
      else { stop(); return; }
      if (data.error) stop();
    }
    const unavailable = () => respond({error:'unavailable'});
    try {
      const {response} = await dialog.showMessageBox(win, {
        type:'question', title:'POCKET TX', cancelId:1, defaultId:1, noLink:true,
        message:bg ? 'Да се използва ли местоположението на този компютър?' : 'Use this PC’s location?',
        detail:bg ? 'POCKET TX ще използва услугата за местоположение на Windows за картата и маршрутите. Можете да я спрете от картата.'
          : 'POCKET TX will use Windows Location Services for your map and journeys. You can stop it from the map.',
        buttons:bg ? ['Разреши', 'Отказ'] : ['Allow', 'Cancel']
      });
      if (watch !== request) return;
      if (response !== 0 || !trusted(event)) return respond({error:'denied'});
      const executable = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
      const child = request.child = spawn(executable,
        ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
          path.join(__dirname,'location.ps1'),String(process.pid)],
        {windowsHide:true,stdio:['ignore','pipe','ignore']});
      child.once('error', unavailable);
      child.once('close', unavailable);
      const output = createInterface({input:child.stdout});
      output.on('line', line => {
        try {
          const {lat,lng,accuracy,error} = JSON.parse(line);
          if (error === 'denied') return respond({error});
          if (![lat,lng,accuracy].every(Number.isFinite)) return unavailable();
          respond({lat,lng,accuracy});
        } catch { unavailable(); }
      });
    } catch { unavailable(); }
  });
}

async function launch() {
  const desktopSession = session.defaultSession;
  process.env.POCKET_TX_DATA_DIR = accountDirectory();
  process.env.POCKET_TX_ORIGIN = origin;
  const {createPocketServer} = await import(pathToFileURL(path.join(appRoot, 'server.mjs')).href);
  server = createPocketServer();
  const pipeName = 'pocket-tx-' + randomUUID();
  const socketPath = process.platform === 'win32' ? '\\\\.\\pipe\\' + pipeName : path.join(app.getPath('temp'), pipeName);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  desktopSession.protocol.handle('https', request => {
    if (!sameOrigin(request.url)) return desktopSession.fetch(request, {bypassCustomProtocolHandlers:true});
    return requestApplication(request, socketPath, desktopSession.cookies);
  });
  desktopSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(permission === 'fullscreen' && contents === mainWindow?.webContents &&
      details.isMainFrame && sameOrigin(details.requestingUrl));
  });
  desktopSession.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  const icon = path.join(__dirname, 'pocket-tx.ico');
  mainWindow = new BrowserWindow({
    width:1280, height:860, minWidth:390, minHeight:480, show:false, title:'POCKET TX',
    ...(fs.existsSync(icon) ? {icon} : {}), backgroundColor:'#302339',
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, webSecurity:true,
      preload:path.join(__dirname,'preload.cjs')}
  });
  installLocationBridge(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({url}) => {
    openExternal(url);
    return {action:'deny'};
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  await mainWindow.loadURL(origin + '/#explore');
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { server?.close(); });
  app.whenReady().then(launch).catch(error => {
    dialog.showErrorBox('POCKET TX', 'The desktop app could not start.\n\n' + error.message);
    app.quit();
  });
} else {
  app.quit();
}
