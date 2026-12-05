@echo off
title GlassFlow Desktop Launcher
cd /d "%~dp0"
python desktop.py
if errorlevel 1 pause
