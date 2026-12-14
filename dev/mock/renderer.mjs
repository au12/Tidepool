// A fake UPnP/DLNA media renderer that behaves like a Denon/Marantz receiver with HEOS:
// its description sits at :<port>/upnp/desc/aios_device/aios_device.xml with the renderer
// embedded in a root "AiosDevice"; it wants DIDL-Lite metadata with every URI, rejects
// audio/x-* MIME types, answers the first Play after "standby" with error 701, fetches the
// stream itself (HEAD + a first chunk) and supports SetNextAVTransportURI (gapless).
//
//   import { startRenderer } from './renderer.mjs'
//   startRenderer({ port: 9410, name: 'Living Room', speed: 1 })
//
// GET /mock/state shows what it is doing; POST /mock/standby puts it back in standby.
import http from 'node:http';

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const hms = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const parseHms = (v) => (v ? v.split(':').map(Number).reduce((a, p) => a * 60 + p, 0) : 0);

export function startRenderer({ port = 9410, name = 'Living Room', speed = Number(process.env.MOCK_RENDERER_SPEED || 1) } = {}) {
  const udn = `uuid:mock-denon-${port}`;
  const st = {
    standby: true,
    uri: '',
    meta: '',
    nextUri: '',
    nextMeta: '',
    transport: 'NO_MEDIA_PRESENT',
    startedAt: 0,
    pausedAt: 0,
    duration: 0,
    volume: 30,
    fetched: [],
    log: [],
  };
  const durationOf = (meta) => parseHms((/duration="([^"]+)"/.exec(unesc(meta)) || [])[1]?.split('.')[0]);
  const position = () => {
    if (st.transport === 'PLAYING') return ((Date.now() - st.startedAt) / 1000) * speed;
    if (st.transport === 'PAUSED_PLAYBACK') return st.pausedAt;
    return 0;
  };
  // Move on when a song ends: to the queued "next" URI if there is one, else stop.
  const tick = () => {
    if (st.transport !== 'PLAYING' || !st.duration) return;
    if (position() < st.duration) return;
    if (st.nextUri) {
      st.uri = st.nextUri;
      st.meta = st.nextMeta;
      st.nextUri = '';
      st.nextMeta = '';
      st.duration = durationOf(st.meta);
      st.startedAt = Date.now();
      st.log.push('gapless next');
      void fetchStream(st.uri);
    } else {
      st.transport = 'STOPPED';
      st.log.push('ended');
    }
  };
  const timer = setInterval(tick, 100);

  async function fetchStream(uri) {
    try {
      const head = await fetch(uri, { method: 'HEAD' });
      const get = await fetch(uri, { headers: { range: 'bytes=0-' } });
      const reader = get.body?.getReader();
      if (reader) {
        await reader.read();
        await reader.cancel();
      }
      st.fetched.push({ uri, head: head.status, get: get.status, type: get.headers.get('content-type'), dlna: get.headers.get('contentfeatures.dlna.org') });
      return head.ok && get.ok;
    } catch (e) {
      st.fetched.push({ uri, error: String(e) });
      return false;
    }
  }

  const desc = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion>
<device><deviceType>urn:schemas-denon-com:device:AiosDevice:1</deviceType><friendlyName>${xmlEsc(name)}</friendlyName>
<manufacturer>Denon</manufacturer><modelName>*AVR-X3800H (mock)</modelName><modelNumber>X3800H</modelNumber><UDN>uuid:mock-aios-${port}</UDN>
<deviceList>
 <device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>${xmlEsc(name)}</friendlyName>
 <manufacturer>Denon</manufacturer><modelName>*AVR-X3800H (mock)</modelName><UDN>${udn}</UDN>
 <serviceList>
  <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><serviceId>urn:upnp-org:serviceId:AVTransport</serviceId><SCPDURL>/upnp/scpd/AVTransport.xml</SCPDURL><controlURL>/upnp/control/AVTransport</controlURL><eventSubURL>/upnp/event/AVTransport</eventSubURL></service>
  <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId><SCPDURL>/upnp/scpd/RenderingControl.xml</SCPDURL><controlURL>/upnp/control/RenderingControl</controlURL><eventSubURL>/upnp/event/RenderingControl</eventSubURL></service>
  <service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId><SCPDURL>/upnp/scpd/ConnectionManager.xml</SCPDURL><controlURL>/upnp/control/ConnectionManager</controlURL><eventSubURL>/upnp/event/ConnectionManager</eventSubURL></service>
 </serviceList></device>
</deviceList></device></root>`;

  const scpd = `<?xml version="1.0"?><scpd xmlns="urn:schemas-upnp-org:service-1-0"><actionList>
${['SetAVTransportURI', 'SetNextAVTransportURI', 'Play', 'Pause', 'Stop', 'Seek', 'GetPositionInfo', 'GetTransportInfo'].map((a) => `<action><name>${a}</name></action>`).join('')}
</actionList></scpd>`;

  const reply = (res, service, action, out) => {
    const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action}Response xmlns:u="${service}">${Object.entries(out)
      .map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`)
      .join('')}</u:${action}Response></s:Body></s:Envelope>`;
    res.writeHead(200, { 'content-type': 'text/xml; charset="utf-8"' });
    res.end(body);
  };
  const fault = (res, code, description) => {
    st.log.push(`fault ${code} ${description}`);
    res.writeHead(500, { 'content-type': 'text/xml; charset="utf-8"' });
    res.end(
      `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode><errorDescription>${xmlEsc(description)}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`,
    );
  };
  const arg = (body, name) => unesc((new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body) || [])[1] ?? '');

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://localhost:${port}`);
    if (req.method === 'GET' && u.pathname === '/upnp/desc/aios_device/aios_device.xml') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(desc);
    }
    if (req.method === 'GET' && u.pathname.startsWith('/upnp/scpd/')) {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(u.pathname.includes('AVTransport') ? scpd : '<scpd/>');
    }
    if (u.pathname === '/mock/state') {
      tick();
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ...st, position: position(), meta: st.meta.slice(0, 2000) }));
    }
    if (u.pathname === '/mock/standby') {
      st.standby = true;
      st.transport = 'STOPPED';
      res.writeHead(204);
      return res.end();
    }
    if (req.method !== 'POST' || !u.pathname.startsWith('/upnp/control/')) {
      res.writeHead(404);
      return res.end();
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const action = /#(\w+)"?$/.exec(String(req.headers.soapaction || ''))?.[1] ?? '';
    const service = String(req.headers.soapaction || '').replace(/^"|#.*$/g, '');
    st.log.push(action);
    tick();
    switch (action) {
      case 'SetAVTransportURI':
      case 'SetNextAVTransportURI': {
        const uri = arg(body, action === 'SetAVTransportURI' ? 'CurrentURI' : 'NextURI');
        const meta = arg(body, action === 'SetAVTransportURI' ? 'CurrentURIMetaData' : 'NextURIMetaData');
        if (!/<DIDL-Lite/.test(meta)) return fault(res, 714, 'Illegal MIME-type (metadata required)');
        if (/protocolInfo="http-get:\*:audio\/x-/.test(meta)) return fault(res, 714, 'Illegal MIME-type');
        if (action === 'SetAVTransportURI') {
          st.uri = uri;
          st.meta = meta;
          st.nextUri = '';
          st.duration = durationOf(meta);
          st.transport = 'STOPPED';
        } else {
          st.nextUri = uri;
          st.nextMeta = meta;
        }
        return reply(res, service, action, {});
      }
      case 'Play': {
        if (st.standby) {
          st.standby = false; // wakes up, but this first Play is refused
          return fault(res, 701, 'Transition not available');
        }
        if (!st.uri) return fault(res, 701, 'No media');
        if (st.transport === 'PAUSED_PLAYBACK') {
          st.startedAt = Date.now() - (st.pausedAt / speed) * 1000;
        } else if (st.transport !== 'PLAYING') {
          if (!(await fetchStream(st.uri))) return fault(res, 716, 'Resource not found');
          st.startedAt = Date.now();
        }
        st.transport = 'PLAYING';
        return reply(res, service, action, {});
      }
      case 'Pause':
        if (st.transport === 'PLAYING') {
          st.pausedAt = position();
          st.transport = 'PAUSED_PLAYBACK';
        }
        return reply(res, service, action, {});
      case 'Stop':
        if (st.uri) st.transport = 'STOPPED';
        return reply(res, service, action, {});
      case 'Seek': {
        const target = parseHms(arg(body, 'Target'));
        if (st.transport === 'PLAYING') st.startedAt = Date.now() - (target / speed) * 1000;
        else st.pausedAt = target;
        return reply(res, service, action, {});
      }
      case 'GetTransportInfo':
        return reply(res, service, action, { CurrentTransportState: st.transport, CurrentTransportStatus: 'OK', CurrentSpeed: '1' });
      case 'GetPositionInfo':
        return reply(res, service, action, {
          Track: st.uri ? 1 : 0,
          TrackDuration: hms(st.duration),
          TrackMetaData: st.meta,
          TrackURI: st.uri,
          RelTime: hms(position()),
          AbsTime: hms(position()),
          RelCount: 2147483647,
          AbsCount: 2147483647,
        });
      case 'GetVolume':
        return reply(res, service, action, { CurrentVolume: st.volume });
      case 'SetVolume':
        st.volume = Number(arg(body, 'DesiredVolume'));
        return reply(res, service, action, {});
      case 'GetProtocolInfo':
        return reply(res, service, action, { Source: '', Sink: 'http-get:*:audio/flac:*,http-get:*:audio/mpeg:*,http-get:*:audio/mp4:*,http-get:*:audio/wav:*,http-get:*:audio/L16;rate=44100;channels=2:*' });
      default:
        return fault(res, 401, 'Invalid Action');
    }
  });
  server.listen(port);
  return {
    server,
    state: st,
    close: () => {
      clearInterval(timer);
      server.close();
    },
  };
}
