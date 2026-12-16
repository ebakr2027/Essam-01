param(
  [ValidateSet('192.168.1.14', '10.17.0.13', '192.168.137.1')]
  [string]$BindAddress = '192.168.137.1'
)

$ErrorActionPreference = 'Stop'
$privateCertificate = Join-Path $env:USERPROFILE 'Documents\Codex\meat-factory-erp-private\android-lan\factory-server.pfx'

if (-not (Test-Path -LiteralPath $privateCertificate -PathType Leaf)) {
  throw "شهادة خادم الاختبار غير موجودة: $privateCertificate"
}

$env:HOST = $BindAddress
$env:PORT = '3001'
$env:TLS_PFX_PATH = $privateCertificate
$env:TLS_PFX_PASSPHRASE = ''
Remove-Item Env:TLS_CERT_PATH -ErrorAction SilentlyContinue
Remove-Item Env:TLS_KEY_PATH -ErrorAction SilentlyContinue

Write-Host "سيعمل الخادم عبر HTTPS على https://$BindAddress`:3001"
Write-Host 'اترك هذه النافذة مفتوحة أثناء استخدام تطبيق Android.'

npm run build
if ($LASTEXITCODE -ne 0) { throw 'فشل تجهيز ملفات النظام. لم يتم تشغيل الخادم.' }

npm run server
