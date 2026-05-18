Start-Process -FilePath "powershell" -ArgumentList "-ExecutionPolicy Bypass -File .\\run_master_admin_backend.ps1" -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
Start-Process -FilePath "powershell" -ArgumentList "-ExecutionPolicy Bypass -File .\\run_master_admin_frontend.ps1" -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
Write-Output "Master Admin backend and frontend started."
