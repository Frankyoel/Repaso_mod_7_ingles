@echo off
title Modulo 7 - Entrenador de Ingles (Rust)
cd /d "%~dp0"
if exist "target\release\modulo7_web.exe" (
    "target\release\modulo7_web.exe"
) else (
    echo Compilando y ejecutando con Cargo...
    cargo run --release
)
pause
