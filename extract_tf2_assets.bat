@echo off
setlocal
cd /d "%~dp0"
title Gorge Reborn - TF2 Asset Extractor

echo ==================================================
echo   Gorge Reborn - TF2 Asset Extractor
echo ==================================================
echo.

where py >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was not found. Install Python 3 from python.org first.
  echo         Remember to enable "Add Python to PATH" during installation.
  pause
  exit /b 1
)

if not exist ".asset-venv\Scripts\python.exe" (
  echo [SETUP] Creating a local Python environment...
  py -3 -m venv .asset-venv
  if errorlevel 1 goto :failed
)

call ".asset-venv\Scripts\activate.bat"
echo [SETUP] Installing extractor requirements...
python -m pip install --disable-pip-version-check -q -r requirements-assets.txt
if errorlevel 1 goto :failed

echo.
if "%~1"=="" (
  python tools\extract_tf2_assets.py
) else (
  python tools\extract_tf2_assets.py --tf-dir "%~1"
)
if errorlevel 1 goto :failed

echo.
echo Done. Send tf2_assets_for_gorge.zip in the Arena chat.
pause
exit /b 0

:failed
echo.
echo Extraction failed. Take a screenshot of this window and send it to Pai.
pause
exit /b 1
