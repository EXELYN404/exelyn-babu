# Windows Notes for Exelyn Automation Commands

Use these PowerShell forms when running the automation API examples natively on Windows.

## Set the API Host

`EXELYN_HOST` is a shell convention in this skill. In PowerShell, set it as:

```powershell
$env:EXELYN_HOST = "https://app.all-hands.dev"
```

## Authentication Header

```powershell
$headers = @{
  Authorization = "Bearer $env:EXELYN_API_KEY"
  "Content-Type" = "application/json"
}
```

## Prompt Preset Request

```powershell
$body = @{
  name = "My Automation Name"
  prompt = "What the automation should do"
  trigger = @{
    type = "cron"
    schedule = "0 9 * * *"
    timezone = "UTC"
  }
} | ConvertTo-Json -Depth 20

Invoke-RestMethod `
  -Uri "$env:EXELYN_HOST/api/automation/v1/preset/prompt" `
  -Method Post `
  -Headers $headers `
  -Body $body
```

## Curl Examples

If copying an existing `curl` snippet, call `curl.exe`, replace `${EXELYN_HOST}` with `$env:EXELYN_HOST`, and replace `${EXELYN_API_KEY}` with `$env:EXELYN_API_KEY`.

```powershell
curl.exe "$env:EXELYN_HOST/api/automation/v1?limit=20" `
  -H "Authorization: Bearer $env:EXELYN_API_KEY"
```

## Packaging Custom Automations

Modern Windows includes `tar.exe`, which can create the `.tar.gz` files expected by the upload API:

```powershell
tar.exe -czf $tarball -C $buildDir .
```
