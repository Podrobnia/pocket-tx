import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { handlePocketRequest } from '../server.mjs';

const publicPort = 4174;
const accountPort = 4175;
const privateAddresses = new BlockList();
privateAddresses.addSubnet('10.0.0.0', 8);
privateAddresses.addSubnet('172.16.0.0', 12);
privateAddresses.addSubnet('192.168.0.0', 16);

export function hotspotNetwork(address, prefixText, interfaces = networkInterfaces()) {
  if (!isIPv4(address) || !privateAddresses.check(address)) {
    throw new Error('Choose a private IPv4 address assigned to the hotspot adapter.');
  }
  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) throw new Error('Invalid hotspot network prefix.');
  const assigned = Object.values(interfaces).flat().some(item =>
    item && !item.internal && item.address === address && item.cidr === address + '/' + prefix);
  if (!assigned) throw new Error('The selected hotspot address or subnet has changed. Start sharing again.');
  const subnet = new BlockList();
  subnet.addSubnet(address, prefix);
  return {address, subnet, accountOrigin:'https://' + address + ':' + accountPort};
}

export function hotspotHandler(network, certificate, secure) {
  const host = network.address + ':' + (secure ? accountPort : publicPort);
  return (req, res) => {
    const peer = req.socket.remoteAddress;
    if (!isIPv4(peer) || !privateAddresses.check(peer) || !network.subnet.check(peer) || req.headers.host !== host) {
      res.writeHead(403, {'Cache-Control':'no-store'});
      return res.end();
    }
    if (req.url.split('?')[0] === '/hotspot-ca.cer') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, {Allow:'GET, HEAD'});
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type':'application/x-x509-ca-cert',
        'Content-Disposition':'attachment; filename="pocket-tx-hotspot-ca.cer"',
        'Content-Length':certificate.raw.length,
        'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff'
      });
      return res.end(req.method === 'HEAD' ? undefined : certificate.raw);
    }
    return handlePocketRequest(req, res, secure ? undefined : {accountOrigin:network.accountOrigin});
  };
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({host, port, exclusive:true}, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

function stop(server) {
  if (!server.listening) return Promise.resolve();
  return new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
}

async function main() {
  const env = process.env;
  const network = hotspotNetwork(env.POCKET_TX_LAN_ADDRESS, env.POCKET_TX_LAN_PREFIX);
  if (!env.POCKET_TX_DATA_DIR) throw new Error('The sharing launcher must select a private account directory.');
  if (!env.POCKET_TX_LAN_PFX || !env.POCKET_TX_LAN_PASSPHRASE || !env.POCKET_TX_LAN_CA) {
    throw new Error('The hotspot server certificate and its public CA certificate are required.');
  }
  const [pfx, ca] = await Promise.all([readFile(env.POCKET_TX_LAN_PFX), readFile(env.POCKET_TX_LAN_CA)]);
  const certificate = new X509Certificate(ca);
  if (!certificate.ca) throw new Error('The hotspot certificate download must be a public CA certificate.');
  env.POCKET_TX_ORIGIN = network.accountOrigin;
  const publicServer = createHttpServer(hotspotHandler(network, certificate, false));
  const accountServer = createHttpsServer({pfx, passphrase:env.POCKET_TX_LAN_PASSPHRASE, minVersion:'TLSv1.2'},
    hotspotHandler(network, certificate, true));
  delete env.POCKET_TX_LAN_PASSPHRASE;
  const stopSharing = () => Promise.all([stop(publicServer), stop(accountServer)]);
  try {
    await listen(accountServer, network.address, accountPort);
    await listen(publicServer, network.address, publicPort);
  } catch (error) {
    await stopSharing();
    throw error;
  }
  const finish = () => { stopSharing().then(() => process.exit(0)); };
  process.once('SIGINT', finish);
  process.once('SIGTERM', finish);
  if (env.POCKET_TX_LAN_PARENT === 'stdin') {
    process.stdin.once('end', finish);
    process.stdin.resume();
  }
  console.log('POCKET TX Wi-Fi guide: http://' + network.address + ':' + publicPort + '/');
  console.log('Saved, Day Planner and Personal Journal: ' + network.accountOrigin + '/');
  console.log('Public certificate SHA-256: ' + certificate.fingerprint256);
  console.log('Press Ctrl+C or close this sharing window to stop.');
}

if (import.meta.main) {
  main().catch(error => {
    console.error('Could not start POCKET TX Wi-Fi sharing: ' + error.message);
    process.exitCode = 1;
  });
}
