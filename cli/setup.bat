@echo off
echo ========================================
echo   JARVIS CLI Setup - Windows
echo ========================================
echo.

echo Installing dependencies...
call npm install

echo.
echo Building JARVIS CLI...
call npm run build

echo.
echo Linking JARVIS globally...
call npm link

echo.
echo ========================================
echo   JARVIS CLI Setup Complete!
echo ========================================
echo.
echo You can now run:
echo   jarvis          - Start JARVIS CLI
echo   jarvis-cli      - Alternative command
echo.
echo Make sure LM Studio is running on localhost:1234
echo for AI features to work.
echo.
pause