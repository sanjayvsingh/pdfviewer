@echo off
title Update PDF View
node "%~dp0server.mjs"
if errorlevel 1 pause
