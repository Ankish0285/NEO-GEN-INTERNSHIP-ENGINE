@echo off
cd /d "d:\my code\my project\NEOGEN INTERNSHIP ENGINE\.worktrees\resume-builder-fix\frontend"
node node_modules\vite\bin\vite.js build
echo VITE_EXIT:%ERRORLEVEL%
