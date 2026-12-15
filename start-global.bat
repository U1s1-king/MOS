@echo off
cd /d "%~dp0"
wscript.exe "%~dp0scripts\desktop_shell.vbs" %*
