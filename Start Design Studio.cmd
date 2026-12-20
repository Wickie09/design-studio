@echo off
rem Double-click to start Design Studio (desktop app with the ChatGPT panel)
cd /d "%~dp0"
if not exist node_modules\electron (
  echo First run: installing, this takes a few minutes...
  call npm install
)
call npm run app
