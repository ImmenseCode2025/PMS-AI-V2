@echo off
powershell -NoExit -Command "Set-Location 'D:\PMS AI\backend'; & 'C:\ProgramData\anaconda3\python.exe' run_camera_ai_server.py"