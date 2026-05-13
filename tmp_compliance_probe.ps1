$ErrorActionPreference='Stop'
$base='http://127.0.0.1:8016/api'
$loginBody=@{username='admin';password='admin123'}|ConvertTo-Json
$login=Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body $loginBody
$headers=@{Authorization="Bearer $($login.access_token)"}
$companyId=7
$ctx=Invoke-RestMethod -Method Get -Uri "$base/compliance/gst/platform/context?company_id=$companyId" -Headers $headers
$clientId=$ctx.data.clientId
$fy=$ctx.data.activeFinancialYearId
$period='042025'

$resp=Invoke-RestMethod -Method Get -Uri "$base/compliance/gst/reports/compliance/$clientId?company_id=$companyId&financialYearId=$fy&returnPeriod=$period" -Headers $headers
$rows=@($resp.data.complianceStatus)
"compliance rows count=$($rows.Count)"
if($rows.Count -gt 0){
  $r=$rows[0]
  "period=$($r.returnPeriod) g1=$($r.gstr1.status) g2=$($r.gstr2b.status) g3=$($r.gstr3b.status) books=$($r.booksData.status)"
}

$resp2=Invoke-RestMethod -Method Get -Uri "$base/compliance/gst/reports/compliance/$clientId?company_id=$companyId&financialYearId=$fy" -Headers $headers
$rows2=@($resp2.data.complianceStatus)
"full FY rows=$($rows2.Count)"
"available periods with gstr2b status=Available: " + (($rows2 | Where-Object {$_.gstr2b.status -eq 'Available'} | Select-Object -ExpandProperty returnPeriod) -join ',')
"updated periods books status=Updated: " + (($rows2 | Where-Object {$_.booksData.status -eq 'Updated'} | Select-Object -ExpandProperty returnPeriod) -join ',')
