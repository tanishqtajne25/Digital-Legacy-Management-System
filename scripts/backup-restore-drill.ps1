param(
  [string]$Service = 'db-test',
  [string]$SourceDb = 'legacy_test'
)

$ErrorActionPreference = 'Stop'
$drillDb = 'legacy_restore_drill'
$tmpDump = Join-Path ([System.IO.Path]::GetTempPath()) 'legacy-backup-drill.dump'

try {
  Write-Host "[1/5] Counting source rows in $SourceDb ($Service)..."
  $srcCounts = (docker compose exec -T $Service psql -U postgres -d $SourceDb -tAc `
    "SELECT (SELECT count(*) FROM users) || ',' || (SELECT count(*) FROM assets) || ',' || (SELECT count(*) FROM claims) || ',' || (SELECT count(*) FROM audit_log);").Trim()
  if ($LASTEXITCODE -ne 0) { throw "Failed to query source counts" }
  Write-Host "      Source counts (users,assets,claims,audit_log): $srcCounts"

  Write-Host "[2/5] Creating custom-format dump inside container & copying checksum..."
  docker compose exec -T $Service sh -c "pg_dump -U postgres -Fc -d $SourceDb > /tmp/drill.dump"
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
  docker compose cp "${Service}:/tmp/drill.dump" $tmpDump | Out-Null
  $hash = (Get-FileHash -Path $tmpDump -Algorithm SHA256).Hash
  Write-Host "      Dump SHA-256: $hash ($((Get-Item $tmpDump).Length) bytes)"

  Write-Host "[3/5] Provisioning ephemeral restore drill DB '$drillDb'..."
  docker compose exec -T $Service psql -U postgres -d postgres -v ON_ERROR_STOP=1 `
    -c "DROP DATABASE IF EXISTS $drillDb;" `
    -c "CREATE DATABASE $drillDb;"
  if ($LASTEXITCODE -ne 0) { throw "Failed creating drill DB" }

  Write-Host "[4/5] Restoring dump with pg_restore and verifying row parity..."
  docker compose exec -T $Service pg_restore -U postgres -d $drillDb --no-owner /tmp/drill.dump
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }

  $dstCounts = (docker compose exec -T $Service psql -U postgres -d $drillDb -tAc `
    "SELECT (SELECT count(*) FROM users) || ',' || (SELECT count(*) FROM assets) || ',' || (SELECT count(*) FROM claims) || ',' || (SELECT count(*) FROM audit_log);").Trim()
  if ($LASTEXITCODE -ne 0) { throw "Failed to query restored counts" }
  Write-Host "      Restored counts (users,assets,claims,audit_log): $dstCounts"

  if ($srcCounts -ne $dstCounts) {
    throw "Row count mismatch: source=$srcCounts restored=$dstCounts"
  }

  Write-Host "PASS: Backup and restore drill verified with 100% row parity."
} finally {
  Write-Host "[5/5] Cleaning up ephemeral drill DB and temporary dump..."
  docker compose exec -T $Service psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS $drillDb;" 2>$null | Out-Null
  docker compose exec -T $Service rm -f /tmp/drill.dump 2>$null | Out-Null
  if (Test-Path $tmpDump) { Remove-Item -Force $tmpDump }
}
