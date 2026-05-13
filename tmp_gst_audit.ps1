$ErrorActionPreference='Stop'
$base='http://127.0.0.1:8016/api'
$loginBody=@{username='admin';password='admin123'}|ConvertTo-Json
$login=Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body $loginBody
$token=$login.access_token
$headers=@{Authorization="Bearer $token"}

$companies=Invoke-RestMethod -Method Get -Uri "$base/companies" -Headers $headers
$mk=($companies | Where-Object { $_.display_name -like '*MAGNETKRAFT*' })[0]
$companyId=$mk.id
$ctx=Invoke-RestMethod -Method Get -Uri "$base/compliance/gst/platform/context?company_id=$companyId" -Headers $headers
$clientId=$ctx.data.clientId
$fyId=$ctx.data.activeFinancialYearId
$period='042025'

$endpoints=@(
  "/compliance/gst/gstr1/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/gstr2b/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/gstr3b/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/einvoice/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/books/sales/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/books/purchases/client/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/tagging/gstr1-books/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=gstr1",
  "/compliance/gst/tagging/gstr1-books/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=books",
  "/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=gstr2b",
  "/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=books",
  "/compliance/gst/tagging/einvoice-books/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=einvoice",
  "/compliance/gst/tagging/einvoice-books/untagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}&source=books",
  "/compliance/gst/tagging/gstr1-books/tagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/tagging/gstr2b-purchases/tagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}",
  "/compliance/gst/tagging/einvoice-books/tagged/${clientId}?company_id=${companyId}&financialYearId=${fyId}&returnPeriod=${period}"
)

function Get-Period($row){
  $keys=@('return_period','returnPeriod','tax_period','period','gstr1_return_period','gstr2b_return_period','books_return_period')
  foreach($k in $keys){
    $prop=$row.PSObject.Properties[$k]
    if($null -ne $prop){
      $v="$($prop.Value)".Trim()
      if($v){ return $v }
    }
  }
  return ''
}

Write-Host "companyId=$companyId clientId=$clientId fyId=$fyId period=$period"
foreach($ep in $endpoints){
  try{
    $resp=Invoke-RestMethod -Method Get -Uri "$base$ep" -Headers $headers
    $payload=$resp.data
    $rows=@()
    if($null -ne $payload.records){ $rows=@($payload.records) }
    elseif($null -ne $payload.monthly){ $rows=@($payload.monthly) }
    elseif($null -ne $payload.rows){ $rows=@($payload.rows) }
    elseif($payload -is [System.Collections.IEnumerable] -and -not ($payload -is [string])){ $rows=@($payload) }

    $periods=@{}
    foreach($r in $rows){
      $p=Get-Period $r
      if($p){ $periods[$p]=$true }
    }
    $keys=($periods.Keys | Sort-Object)
    Write-Host "OK $ep"
    Write-Host "  rows=$($rows.Count) distinctPeriods=$($keys -join ',')"
  } catch {
    Write-Host "ERR $ep"
    Write-Host "  $($_.Exception.Message)"
  }
}
