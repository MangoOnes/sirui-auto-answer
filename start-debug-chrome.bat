@echo off
chcp 65001 >nul
title 用调试端口启动 Chrome（给咩咩看源码用）

echo ============================================================
echo  1. 先把所有 Chrome 窗口关干净（这一步会强制结束 Chrome）
echo  2. 然后用调试端口 9222 重新启动，并恢复上次的标签页
echo ============================================================
echo.
pause

echo [1/3] 正在关闭 Chrome...
taskkill /IM chrome.exe /F >nul 2>&1
timeout /t 3 >nul

echo [2/3] 正在用调试端口启动 Chrome...
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --restore-last-session
timeout /t 4 >nul

echo [3/3] 检查调试端口...
curl -s http://127.0.0.1:9222/json/version
echo.
echo.
echo 如果上面打印了 Browser / webSocketDebuggerUrl 之类的信息，就说明成功了喵～
echo 现在可以告诉咩咩「开好了」，咩咩就能直接读网页源码喵。
echo.
pause
