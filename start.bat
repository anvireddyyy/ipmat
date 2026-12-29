@echo off
title IPMAT Study Portal
cls
echo ============================================================
echo   IPMAT Study Portal & Practice System
echo ============================================================
echo.
if not exist node_modules (
  echo   First time setup: Installing dependencies...
  call npm install
)
echo.
echo   Starting server on http://localhost:3000 ...
echo.
start http://localhost:3000
node server.js
pause
