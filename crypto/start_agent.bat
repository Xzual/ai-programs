@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    uv venv --python 3.12
    if errorlevel 1 exit /b 1
)
uv pip install --python ".venv\Scripts\python.exe" -r requirements.txt
if errorlevel 1 exit /b 1
cd ..
call npm run crypto:observer
exit /b %errorlevel%
