/* eslint-disable @typescript-eslint/no-require-imports -- node loads this with --require, before modules exist */
/* Local tests only, loaded with NODE_OPTIONS=--require. Sends this process's
   traffic for the TEST Supabase host and Gemini to tests/local-stack/services.mjs
   on 127.0.0.1 and refuses every other outside address, so a local run cannot
   reach a hosted project or spend a live Gemini request. The app itself is
   unchanged: it keeps its real addresses, keys policy and checks. */
const tls = require("node:tls");
const net = require("node:net");
const PORT = Number(process.env.DARB_LOCAL_TLS_PORT || 4443);
const LOCAL = new Set(["sdszcralogcrujtyghig.supabase.co", "generativelanguage.googleapis.com"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"]);
const connectTls = tls.connect;
tls.connect = function (...args) {
  const o = args[0] && typeof args[0] === "object" ? args[0] : null;
  const host = String(o?.host ?? o?.hostname ?? o?.servername ?? "");
  if (o && LOCAL.has(host)) return connectTls.call(this, { ...o, host: "127.0.0.1", port: PORT, servername: host, session: undefined }, ...args.slice(1));
  return connectTls.apply(this, args);
};
const connectNet = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === "object" ? first.host : typeof args[1] === "string" ? args[1] : undefined;
  if (host && !first?.path && !LOOPBACK.has(host)) {
    process.nextTick(() => this.destroy(new Error(`local test stack: outside address refused (${host})`)));
    return this;
  }
  return connectNet.apply(this, args);
};
