param(
    [string]$ProjectId = "",
    [string]$Region = "asia-south1",
    [string]$ServiceName = "darklens-api",
    [string]$AllowedExtensionId = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
    Write-Error "Google Cloud CLI (gcloud) is not installed or not on PATH. Install it from https://cloud.google.com/sdk/docs/install and rerun this script."
    exit 1
}

if ([string]::IsNullOrWhiteSpace($ProjectId)) {
    $prevErrorAction = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $configuredProject = (& gcloud config get-value project 2>$null | Out-String).Trim()
    } finally {
        $ErrorActionPreference = $prevErrorAction
    }
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($configuredProject) -and $configuredProject -ne "(unset)") {
        $ProjectId = $configuredProject
    } else {
        $ProjectId = (Read-Host "Enter Google Cloud Project ID").Trim()
    }
}

if ([string]::IsNullOrWhiteSpace($ProjectId)) {
    Write-Error "A Google Cloud Project ID is required."
    exit 1
}

if (-not [string]::IsNullOrWhiteSpace($AllowedExtensionId)) {
    $AllowedExtensionId = $AllowedExtensionId.Trim().ToLowerInvariant()
    if ($AllowedExtensionId -notmatch "^[a-p]{32}$") {
        Write-Error "AllowedExtensionId must be a 32-character lowercase a-p Chrome extension ID."
        exit 1
    }
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$geminiKey = $env:GEMINI_API_KEY
$bstr = [IntPtr]::Zero
$envPairs = $null
$envVarArg = $null

try {
    if ([string]::IsNullOrWhiteSpace($geminiKey)) {
        $secureKey = Read-Host -AsSecureString "Enter GEMINI_API_KEY"
        $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
        $geminiKey = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    }

    if ([string]::IsNullOrWhiteSpace($geminiKey)) {
        Write-Error "GEMINI_API_KEY is required."
        exit 1
    }
    $geminiKey = $geminiKey.Trim()

    $contributorSalt = $env:DARKLENS_CONTRIBUTOR_SALT
    if ([string]::IsNullOrWhiteSpace($contributorSalt)) {
        $saltBytes = New-Object byte[] 32
        $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try {
            $rng.GetBytes($saltBytes)
        } finally {
            $rng.Dispose()
        }
        $contributorSalt = ([System.BitConverter]::ToString($saltBytes) -replace "-", "").ToLowerInvariant()
    } else {
        $contributorSalt = $contributorSalt.Trim()
    }

    $envPairs = @(
        "GEMINI_API_KEY=$geminiKey",
        "GEMINI_MODEL=gemini-helium",
        "TRUST_PROXY_HEADERS=1",
        "RATE_LIMIT_PER_MIN=60",
        "DARKLENS_CONTRIBUTOR_SALT=$contributorSalt"
    )
    if (-not [string]::IsNullOrWhiteSpace($AllowedExtensionId)) {
        $envPairs += "ALLOWED_EXTENSION_ID=$AllowedExtensionId"
    }
    $envVarArg = ($envPairs -join ",")

    Push-Location $repoRoot
    try {
        Write-Host "Enabling Cloud Run and Cloud Build APIs for project '$ProjectId'..."
        & gcloud services enable run.googleapis.com cloudbuild.googleapis.com --project $ProjectId --quiet
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to enable required Google Cloud APIs (exit code $LASTEXITCODE)."
        }

        Write-Host "Deploying '$ServiceName' to Cloud Run ($Region)..."
        & gcloud run deploy $ServiceName --source . --project $ProjectId --region $Region --no-invoker-iam-check --set-env-vars $envVarArg --quiet
        if ($LASTEXITCODE -ne 0) {
            throw "Cloud Run deployment failed (exit code $LASTEXITCODE)."
        }

        $serviceUrl = (& gcloud run services describe $ServiceName --project $ProjectId --region $Region --format="value(status.url)" | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($serviceUrl)) {
            throw "Failed to retrieve deployed service URL (exit code $LASTEXITCODE)."
        }

        Write-Host "Deployed URL: $serviceUrl"
        $health = Invoke-RestMethod -Uri "$serviceUrl/healthz" -Method Get
        Write-Host ("Health check: " + ($health | ConvertTo-Json -Compress))
        Write-Host "Package the production extension with:"
        Write-Host "  python scripts/package_extension.py --prod --backend-url $serviceUrl"
    } finally {
        Pop-Location
    }
} finally {
    if ($bstr -ne [IntPtr]::Zero) {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    $geminiKey = $null
    $contributorSalt = $null
    $envPairs = $null
    $envVarArg = $null
}
