[CmdletBinding()]
param(
    [string]$Profile = 'mindguard'
)

$ErrorActionPreference = 'Stop'
# The relay container serves the account, sharing, chat, and voice APIs.
& (Join-Path $PSScriptRoot 'voice-local.ps1') -Action Up -RelayOnly -Profile $Profile
