import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleApiRequest } from './api.js'
import { initDb } from './db.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')

const PORT = Number(process.env.PORT || 3001)
const isLanRequested = process.argv.includes('--lan') || process.env.HOST === '0.0.0.0'
const HOST = process.env.HOST || (isLanRequested ? '0.0.0.0' : '127.0.0.1')
const TLS_CERT_PATH = process.env.TLS_CERT_PATH
const TLS_KEY_PATH = process.env.TLS_KEY_PATH
const TLS_PFX_PATH = process.env.TLS_PFX_PATH
const TLS_PFX_PASSPHRASE = process.env.TLS_PFX_PASSPHRASE || undefined
const isLoopbackHost = ['127.0.0.1', '::1', 'localhost'].includes(HOST)

if (TLS_PFX_PATH && (TLS_CERT_PATH || TLS_KEY_PATH)) {
  throw new Error('استخدم إما شهادة PFX أو ملفي الشهادة والمفتاح، وليس الاثنين معاً.')
}
if (Boolean(TLS_CERT_PATH) !== Boolean(TLS_KEY_PATH)) {
  throw new Error('يجب ضبط TLS_CERT_PATH وTLS_KEY_PATH معاً لتشغيل الخادم عبر HTTPS.')
}

if (!isLoopbackHost && !TLS_PFX_PATH && !TLS_CERT_PATH) {
  throw new Error('رفض تشغيل الخادم على الشبكة دون تشفير. وفر TLS_CERT_PATH وTLS_KEY_PATH أو استخدم 127.0.0.1 خلف وكيل HTTPS.')
}

const tlsOptions = TLS_PFX_PATH
  ? { pfx: fs.readFileSync(TLS_PFX_PATH), ...(TLS_PFX_PASSPHRASE ? { passphrase: TLS_PFX_PASSPHRASE } : {}) }
  : (TLS_CERT_PATH ? { cert: fs.readFileSync(TLS_CERT_PATH), key: fs.readFileSync(TLS_KEY_PATH) } : null)

// Initialize persistent DB on server start
initDb()

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

function serveStatic(req, res) {
  if (!fs.existsSync(DIST_DIR)) {
    res.statusCode = 503
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<h1>النظام قيد البناء أو لم يتم تشغيل npm run build بعد.</h1>')
    return
  }

  let reqPath
  try {
    reqPath = decodeURIComponent(req.url.split('?')[0])
  } catch {
    res.statusCode = 400
    res.end('Bad Request')
    return
  }
  if (reqPath === '/') reqPath = '/index.html'

  const filePath = path.resolve(DIST_DIR, `.${reqPath}`)

  // Security check: ensure path stays within DIST_DIR
  const relativePath = path.relative(DIST_DIR, filePath)
  if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    res.statusCode = 403
    res.end('Forbidden')
    return
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    res.statusCode = 200
    res.setHeader('Content-Type', contentType)
    fs.createReadStream(filePath).pipe(res)
    return
  }

  // SPA fallback to index.html
  const indexPath = path.join(DIST_DIR, 'index.html')
  if (fs.existsSync(indexPath)) {
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    fs.createReadStream(indexPath).pipe(res)
  } else {
    res.statusCode = 404
    res.end('Not Found')
  }
}

const requestHandler = (req, res) => {
  // Pass to API handler first
  handleApiRequest(req, res, () => {
    // If not an API request, serve static assets
    serveStatic(req, res)
  })
}
const server = tlsOptions
  ? https.createServer(tlsOptions, requestHandler)
  : http.createServer(requestHandler)

server.listen(PORT, HOST, () => {
  console.log(`===================================================`)
  console.log(`  Meat Factory ERP Server Started Successfully!   `)
  console.log(`  Address:         ${tlsOptions ? 'https' : 'http'}://${HOST}:${PORT}          `)
  if (isLoopbackHost) {
    console.log(`  Access Mode:     Localhost Only (Safe Default)   `)
    console.log(`  To enable LAN:   Configure TLS_CERT_PATH and TLS_KEY_PATH`)
  } else {
    console.log(`  Access Mode:     LAN / HTTPS                      `)
  }
  console.log(`===================================================`)
})

process.on('SIGINT', () => {
  console.log('\nShutting down Meat Factory ERP Server...')
  server.close(() => process.exit(0))
})
