@echo off
chcp 65001 >nul
echo 正在启动物资通服务。如系统询问，请允许管理员操作。
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference='Stop'; try { $svc=Get-Service -Name StockFlow; if ($svc.Status -ne 'Running') { $p=Start-Process -FilePath ($env:SystemRoot+'\System32\sc.exe') -ArgumentList 'start','StockFlow' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; if ($p.ExitCode -ne 0) { throw ('服务操作失败，错误码 '+$p.ExitCode) }; $svc.WaitForStatus('Running', '00:00:40') }; Start-Sleep -Seconds 2; $svc.Refresh(); if ($svc.Status -ne 'Running') { throw '请检查物资通服务日志' }; Write-Host '物资通服务已启动。' -ForegroundColor Green } catch { Write-Host $_.Exception.Message -ForegroundColor Red; exit 1 }"
if errorlevel 1 (
  pause
  exit /b 1
)
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 3"
exit /b 0
