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
$uri = "$base/compliance/gst/reconciliation/sales/$clientId" + "?company_id=$companyId" + "&financialYearId=$fy" + "&returnPeriod=$period"
Write-Host $uri
$resp=Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
$data=$resp.data
"matchedCount=" + @($data.matched).Count
"mismatchedCount=" + @($data.mismatched).Count
if(@($data.matched).Count -gt 0){
  $row=@($data.matched)[0]
  "matchedRowKeys=" + (($row.PSObject.Properties.Name | Sort-Object) -join ',')
  if($row.gstr1){ "gstr1Keys=" + (($row.gstr1.PSObject.Properties.Name | Sort-Object) -join ',') }
  if($row.books){ "booksKeys=" + (($row.books.PSObject.Properties.Name | Sort-Object) -join ',') }
}
