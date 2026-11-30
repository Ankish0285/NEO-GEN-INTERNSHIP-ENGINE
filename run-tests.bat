@echo off
cd /d "d:\my code\my project\NEOGEN INTERNSHIP ENGINE\.worktrees\resume-builder-fix\backend"
node node_modules\jest-cli\bin\jest.js --passWithNoTests --forceExit
echo JEST_EXIT:%ERRORLEVEL%
