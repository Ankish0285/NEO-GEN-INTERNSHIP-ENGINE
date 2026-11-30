Set-Location "d:\my code\my project\NEOGEN INTERNSHIP ENGINE\.worktrees\resume-builder-fix\backend"
node ./node_modules/jest-cli/bin/jest.js --passWithNoTests --forceExit
Write-Host "JEST_EXIT:$LASTEXITCODE"
