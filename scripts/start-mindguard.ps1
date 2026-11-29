[CmdletBinding()]
param(
    [string]$Profile = 'mindguard',
    [switch]$LocalDemo
)

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'voice-local.ps1') -Action Up -Profile $Profile -LocalDemo:$LocalDemo
