param(
    [string]$AaApiKey = 'aa_FtVEcNtBlnaiTJxpZaMaVdmAkxEFJQPu',
    [string]$OpenRouterApiKey = '',
    [string]$Sort = '',
    [string]$Limit = '',
    [int]$Days = 0,
    [string]$Period = '',
    [string]$Category = '',
    [string]$Modality = '',
    [string]$ContextBucket = '',
    [string]$LanguageType = '',
    [string]$View = '',
    [int]$AaMaxPages = 0,
    [int]$TimeoutSeconds = 0
)

$ErrorActionPreference = 'Stop'

$script:AA_MODELS_URL = 'https://artificialanalysis.ai/api/v2/language/models'
$script:AA_MODELS_FREE_URL = 'https://artificialanalysis.ai/api/v2/language/models/free'
$script:OR_MODELS_URL = 'https://openrouter.ai/api/v1/models'
$script:OR_RANKINGS_URL = 'https://openrouter.ai/api/v1/datasets/rankings-daily'

function Get-FirstNonEmpty {
    param([string[]]$Candidates)
    foreach ($item in $Candidates) {
        if (-not [string]::IsNullOrWhiteSpace($item)) {
            return $item.Trim()
        }
    }
    return ''
}

function ConvertTo-ClampedInt {
    param(
        [object]$RawValue,
        [int]$Min,
        [int]$Max,
        [int]$DefaultValue
    )
    if ($null -eq $RawValue) { return $DefaultValue }
    $text = [string]$RawValue
    if ([string]::IsNullOrWhiteSpace($text)) { return $DefaultValue }
    $parsed = 0
    if (-not [int]::TryParse($text.Trim(), [ref]$parsed)) {
        return $DefaultValue
    }
    if ($parsed -le 0) { return $DefaultValue }
    if ($parsed -lt $Min) { return $Min }
    if ($parsed -gt $Max) { return $Max }
    return $parsed
}

function Get-Prop {
    param(
        [object]$Obj,
        [string]$Name,
        [object]$Default = $null
    )
    if ($null -eq $Obj -or [string]::IsNullOrEmpty($Name)) { return $Default }
    if ($Obj -is [System.Collections.IDictionary]) {
        if ($null -ne $Obj.PSObject.Methods['ContainsKey']) {
            if ($Obj.ContainsKey($Name)) { return $Obj[$Name] }
        }
        elseif ($Obj.Contains($Name)) {
            return $Obj[$Name]
        }
        return $Default
    }
    $prop = $Obj.PSObject.Properties[$Name]
    if ($null -ne $prop) { return $prop.Value }
    return $Default
}

function ConvertTo-NullableDouble {
    param([object]$Val)
    if ($null -eq $Val) { return $null }
    if ($Val -is [bool]) { return $null }
    $text = ([string]$Val).Trim()
    if ([string]::IsNullOrEmpty($text)) { return $null }
    $num = 0.0
    if ([double]::TryParse($text, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$num)) {
        if (-not [double]::IsNaN($num) -and -not [double]::IsInfinity($num)) {
            return $num
        }
    }
    return $null
}

function ConvertFrom-JsonSafe {
    param([string]$JsonText)
    if ([string]::IsNullOrWhiteSpace($JsonText)) {
        throw [System.InvalidOperationException]::new('响应体为空')
    }
    if ($PSVersionTable.PSVersion.Major -lt 6) {
        Add-Type -AssemblyName System.Web.Extensions -ErrorAction SilentlyContinue
        $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
        $serializer.MaxJsonLength = [int]::MaxValue
        $serializer.RecursionLimit = 256
        return $serializer.DeserializeObject($JsonText)
    }
    return ($JsonText | ConvertFrom-Json)
}

function Resolve-ScriptConfig {
    param(
        [string]$CliAaApiKey = '',
        [string]$CliOpenRouterApiKey = '',
        [string]$CliSort = '',
        [string]$CliLimit = '',
        [int]$CliDays = 0,
        [string]$CliPeriod = '',
        [string]$CliCategory = '',
        [string]$CliModality = '',
        [string]$CliContextBucket = '',
        [string]$CliLanguageType = '',
        [string]$CliView = '',
        [int]$CliAaMaxPages = 0,
        [int]$CliTimeoutSeconds = 0
    )

    $resolvedAaKey = Get-FirstNonEmpty @(
        $CliAaApiKey,
        $env:SHIBA_PARAM_AA_API_KEY,
        $env:SHIBA_PARAM_ARTIFICIAL_ANALYSIS_API_KEY,
        $env:ARTIFICIAL_ANALYSIS_API_KEY,
        $env:AA_API_KEY
    )

    $resolvedOrKey = Get-FirstNonEmpty @(
        $CliOpenRouterApiKey,
        $env:SHIBA_PARAM_OPENROUTER_API_KEY,
        $env:SHIBA_PARAM_OR_API_KEY,
        $env:OPENROUTER_API_KEY
    )

    $validSorts = @('auto', 'overall', 'intelligence', 'coding', 'agentic', 'usage', 'trending', 'speed', 'value', 'context')
    $rawSort = (Get-FirstNonEmpty @($CliSort, $env:SHIBA_PARAM_SORT, 'coding')).ToLowerInvariant()
    $resolvedSort = if ($validSorts -contains $rawSort) { $rawSort } else { 'coding' }

    $rawLimit = Get-FirstNonEmpty @($CliLimit, $env:SHIBA_PARAM_LIMIT)
    if ($rawLimit.ToLowerInvariant() -eq 'all') {
        $resolvedLimit = 200
    }
    else {
        $resolvedLimit = ConvertTo-ClampedInt -RawValue $rawLimit -Min 1 -Max 200 -DefaultValue 15
    }

    $rawDays = if ($CliDays -gt 0) { $CliDays } else { $env:SHIBA_PARAM_DAYS }
    $resolvedDays = ConvertTo-ClampedInt -RawValue $rawDays -Min 1 -Max 365 -DefaultValue 14

    $validPeriods = @('day', 'week', 'month')
    $rawPeriod = (Get-FirstNonEmpty @($CliPeriod, $env:SHIBA_PARAM_PERIOD, 'day')).ToLowerInvariant()
    $resolvedPeriod = if ($validPeriods -contains $rawPeriod) { $rawPeriod } else { 'day' }

    $resolvedCategory = Get-FirstNonEmpty @($CliCategory, $env:SHIBA_PARAM_CATEGORY)
    $resolvedModality = Get-FirstNonEmpty @($CliModality, $env:SHIBA_PARAM_MODALITY)
    $resolvedContextBucket = Get-FirstNonEmpty @($CliContextBucket, $env:SHIBA_PARAM_CONTEXT_BUCKET)
    $resolvedLanguageType = Get-FirstNonEmpty @($CliLanguageType, $env:SHIBA_PARAM_LANGUAGE_TYPE)

    $rawView = (Get-FirstNonEmpty @($CliView, $env:SHIBA_PARAM_VIEW, 'list')).ToLowerInvariant()
    $resolvedView = if ($rawView -eq 'table') { 'table' } else { 'list' }

    $rawAaPages = if ($CliAaMaxPages -gt 0) { $CliAaMaxPages } else { $env:SHIBA_PARAM_AA_PAGES }
    $resolvedAaMaxPages = ConvertTo-ClampedInt -RawValue $rawAaPages -Min 1 -Max 20 -DefaultValue 5

    $rawTimeout = if ($CliTimeoutSeconds -gt 0) { $CliTimeoutSeconds } else { $env:SHIBA_PARAM_TIMEOUT }
    $resolvedTimeout = ConvertTo-ClampedInt -RawValue $rawTimeout -Min 3 -Max 60 -DefaultValue 15

    $warnings = New-Object System.Collections.Generic.List[string]
    if ((-not [string]::IsNullOrEmpty($resolvedCategory) -or -not [string]::IsNullOrEmpty($resolvedLanguageType)) -and $resolvedPeriod -eq 'day') {
        $resolvedPeriod = 'week'
        $warnings.Add('OpenRouter category/language_type 筛选不支持 period=day，已自动切换为 week')
    }
    if ((-not [string]::IsNullOrEmpty($resolvedCategory) -and -not [string]::IsNullOrEmpty($resolvedLanguageType)) -or
        ((-not [string]::IsNullOrEmpty($resolvedCategory) -or -not [string]::IsNullOrEmpty($resolvedLanguageType)) -and
         (-not [string]::IsNullOrEmpty($resolvedModality) -or -not [string]::IsNullOrEmpty($resolvedContextBucket)))) {
        $warnings.Add('OpenRouter 不支持同时组合 category/language_type 与 modality/context_bucket')
    }

    return @{
        AaApiKey         = $resolvedAaKey
        OpenRouterApiKey = $resolvedOrKey
        Sort             = $resolvedSort
        Limit            = $resolvedLimit
        Days             = $resolvedDays
        Period           = $resolvedPeriod
        Category         = $resolvedCategory
        Modality         = $resolvedModality
        ContextBucket    = $resolvedContextBucket
        LanguageType     = $resolvedLanguageType
        View             = $resolvedView
        AaMaxPages       = $resolvedAaMaxPages
        TimeoutSeconds   = $resolvedTimeout
        Warnings         = @($warnings.ToArray())
    }
}

function Enable-ModernTls {
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
    }
    catch {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }
}

function Invoke-JsonGet {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Url,
        [hashtable]$Headers = @{},
        [int]$TimeoutSeconds = 15
    )

    Enable-ModernTls
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = 'GET'
    $req.Accept = 'application/json'
    $req.UserAgent = 'ShibaPlan-Info/1.0'
    $req.Timeout = $TimeoutSeconds * 1000
    $req.ReadWriteTimeout = $TimeoutSeconds * 1000
    $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate

    foreach ($k in $Headers.Keys) {
        if (-not [string]::IsNullOrWhiteSpace([string]$Headers[$k])) {
            $req.Headers[$k] = [string]$Headers[$k]
        }
    }

    $resp = $null
    try {
        $resp = $req.GetResponse()
        $stream = $resp.GetResponseStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
        try {
            $body = $reader.ReadToEnd()
        }
        finally {
            $reader.Dispose()
        }
        return (ConvertFrom-JsonSafe -JsonText $body)
    }
    catch [System.Net.WebException] {
        $errResp = $_.Exception.Response
        $statusCode = $null
        $errBody = ''
        if ($null -ne $errResp) {
            try {
                $statusCode = [int]$errResp.StatusCode
                $errStream = $errResp.GetResponseStream()
                $errReader = New-Object System.IO.StreamReader($errStream, [System.Text.Encoding]::UTF8)
                try {
                    $errBody = $errReader.ReadToEnd()
                }
                finally {
                    $errReader.Dispose()
                }
            }
            catch {
                $errBody = ''
            }
            finally {
                $errResp.Dispose()
            }
        }
        $msg = $_.Exception.Message
        if (-not [string]::IsNullOrWhiteSpace($errBody)) {
            try {
                $parsedErr = ConvertFrom-JsonSafe -JsonText $errBody
                $errObj = Get-Prop $parsedErr 'error'
                $apiMsg = Get-Prop $errObj 'message'
                if ([string]::IsNullOrWhiteSpace($apiMsg)) {
                    $apiMsg = Get-Prop $parsedErr 'message'
                }
                if ([string]::IsNullOrWhiteSpace($apiMsg) -and ($errObj -is [string])) {
                    $apiMsg = $errObj
                }
                if (-not [string]::IsNullOrWhiteSpace($apiMsg)) {
                    $msg = $apiMsg
                }
            }
            catch {
                if ($errBody.Length -gt 160) { $msg = $errBody.Substring(0, 160) } else { $msg = $errBody }
            }
        }
        if ($null -ne $statusCode) {
            throw [System.InvalidOperationException]::new("HTTP ${statusCode}: $msg")
        }
        throw [System.InvalidOperationException]::new($msg)
    }
    finally {
        if ($null -ne $resp) { $resp.Dispose() }
    }
}

function Fetch-ArtificialAnalysisModels {
    param(
        [string]$ApiKey,
        [int]$MaxPages = 5,
        [int]$TimeoutSeconds = 15
    )

    if ([string]::IsNullOrWhiteSpace($ApiKey)) {
        return @{
            status                   = 'skipped_no_key'
            hint                     = '未配置 aa_api_key'
            tier                     = $null
            intelligenceIndexVersion = $null
            count                    = 0
            models                   = @()
            error                    = $null
        }
    }

    try {
        $allModels = New-Object System.Collections.Generic.List[object]
        $page = 1
        $tier = $null
        $idxVersion = $null
        $baseUrl = $script:AA_MODELS_URL
        $usedFreeFallback = $false

        while ($page -le $MaxPages) {
            $url = "${baseUrl}?page=$page"
            try {
                $payload = Invoke-JsonGet -Url $url -Headers @{ 'x-api-key' = $ApiKey } -TimeoutSeconds $TimeoutSeconds
            }
            catch {
                if ($page -eq 1 -and -not $usedFreeFallback -and $_.Exception.Message -match '^HTTP 403:') {
                    $baseUrl = $script:AA_MODELS_FREE_URL
                    $usedFreeFallback = $true
                    $payload = Invoke-JsonGet -Url "${baseUrl}?page=1" -Headers @{ 'x-api-key' = $ApiKey } -TimeoutSeconds $TimeoutSeconds
                }
                else {
                    throw
                }
            }
            if ($null -eq $tier) { $tier = Get-Prop $payload 'tier' }
            if ($null -eq $idxVersion) { $idxVersion = Get-Prop $payload 'intelligence_index_version' }

            $batch = Get-Prop $payload 'data'
            if ($null -eq $batch) { break }
            $batchCount = 0
            foreach ($item in $batch) {
                $allModels.Add($item)
                $batchCount++
            }
            $pagination = Get-Prop $payload 'pagination'
            $hasMore = [bool](Get-Prop $pagination 'has_more' $false)
            if (-not $hasMore -or $batchCount -eq 0) { break }
            $page++
        }

        return @{
            status                   = 'ok'
            hint                     = $null
            tier                     = $tier
            intelligenceIndexVersion = $idxVersion
            count                    = $allModels.Count
            models                   = @($allModels.ToArray())
            error                    = $null
        }
    }
    catch {
        return @{
            status                   = 'error'
            hint                     = $null
            tier                     = $null
            intelligenceIndexVersion = $null
            count                    = 0
            models                   = @()
            error                    = $_.Exception.Message
        }
    }
}

function Fetch-OpenRouterCatalog {
    param(
        [string]$ApiKey = '',
        [int]$TimeoutSeconds = 15
    )

    try {
        $headers = @{}
        if (-not [string]::IsNullOrWhiteSpace($ApiKey)) {
            $headers['Authorization'] = "Bearer $ApiKey"
        }
        $payload = Invoke-JsonGet -Url $script:OR_MODELS_URL -Headers $headers -TimeoutSeconds $TimeoutSeconds
        $rawData = Get-Prop $payload 'data'
        $list = New-Object System.Collections.Generic.List[object]
        if ($null -ne $rawData) {
            foreach ($item in $rawData) {
                $list.Add($item)
            }
        }
        return @{
            status = 'ok'
            count  = $list.Count
            models = @($list.ToArray())
            error  = $null
        }
    }
    catch {
        return @{
            status = 'error'
            count  = 0
            models = @()
            error  = $_.Exception.Message
        }
    }
}

function Fetch-OpenRouterRankings {
    param(
        [hashtable]$Config
    )

    if ([string]::IsNullOrWhiteSpace($Config.OpenRouterApiKey)) {
        return @{
            status      = 'skipped_no_key'
            hint        = '未配置 openrouter_api_key'
            meta        = $null
            attribution = $null
            count       = 0
            rows        = @()
            error       = $null
        }
    }

    try {
        $nowUtc = [DateTime]::UtcNow
        $startUtc = $nowUtc.AddDays(-1 * ($Config.Days - 1))
        $queryPairs = New-Object System.Collections.Generic.List[string]
        $queryPairs.Add("start_date=$($startUtc.ToString('yyyy-MM-dd'))")
        $queryPairs.Add("end_date=$($nowUtc.ToString('yyyy-MM-dd'))")
        $queryPairs.Add("period=$([Uri]::EscapeDataString($Config.Period))")

        if (-not [string]::IsNullOrWhiteSpace($Config.Modality)) {
            $queryPairs.Add("modality=$([Uri]::EscapeDataString($Config.Modality))")
        }
        if (-not [string]::IsNullOrWhiteSpace($Config.ContextBucket)) {
            $queryPairs.Add("context_bucket=$([Uri]::EscapeDataString($Config.ContextBucket))")
        }
        if (-not [string]::IsNullOrWhiteSpace($Config.Category)) {
            $queryPairs.Add("category=$([Uri]::EscapeDataString($Config.Category))")
        }
        if (-not [string]::IsNullOrWhiteSpace($Config.LanguageType)) {
            $queryPairs.Add("language_type=$([Uri]::EscapeDataString($Config.LanguageType))")
        }

        $url = "$($script:OR_RANKINGS_URL)?$($queryPairs -join '&')"
        $payload = Invoke-JsonGet -Url $url -Headers @{ 'Authorization' = "Bearer $($Config.OpenRouterApiKey)" } -TimeoutSeconds $Config.TimeoutSeconds

        $rawRows = Get-Prop $payload 'data'
        $list = New-Object System.Collections.Generic.List[object]
        if ($null -ne $rawRows) {
            foreach ($r in $rawRows) { $list.Add($r) }
        }
        $meta = Get-Prop $payload 'meta'
        $asOf = [string](Get-Prop $meta 'as_of' '')
        $attr = if (-not [string]::IsNullOrWhiteSpace($asOf)) {
            "Source: OpenRouter (openrouter.ai/rankings), as of $asOf."
        }
        else {
            'Source: OpenRouter (openrouter.ai/rankings).'
        }

        return @{
            status      = 'ok'
            hint        = $null
            meta        = $meta
            attribution = $attr
            count       = $list.Count
            rows        = @($list.ToArray())
            error       = $null
        }
    }
    catch {
        return @{
            status      = 'error'
            hint        = $null
            meta        = $null
            attribution = $null
            count       = 0
            rows        = @()
            error       = $_.Exception.Message
        }
    }
}

function Get-NormalizedModelKey {
    param([string]$Raw)
    if ([string]::IsNullOrWhiteSpace($Raw)) { return '' }
    $s = $Raw.Trim().ToLowerInvariant()
    $slashIdx = $s.LastIndexOf('/')
    if ($slashIdx -ge 0) {
        $s = $s.Substring($slashIdx + 1)
    }
    else {
        $s = [regex]::Replace($s, '^[^:]+:\s+', '')
    }
    $s = [regex]::Replace($s, ':[^\s/]+$', '')
    $s = [regex]::Replace($s, '(?:[-_](?:20\d{6}|20\d{2}-\d{2}-\d{2}))+$', '')
    $s = [regex]::Replace($s, '[^a-z0-9]+', '-')
    return $s.Trim('-')
}

function Remove-OpenRouterProviderPrefix {
    param([string]$Name)
    if ([string]::IsNullOrWhiteSpace($Name)) { return '' }
    $trimmed = $Name.Trim()
    $colonIdx = $trimmed.IndexOf(':')
    if ($colonIdx -gt 0 -and $colonIdx -lt 32) {
        return $trimmed.Substring($colonIdx + 1).Trim()
    }
    return $trimmed
}

function Get-OpenRouterCreator {
    param([object]$Model)
    $name = [string](Get-Prop $Model 'name' '')
    $colonIdx = $name.IndexOf(':')
    if ($colonIdx -gt 0 -and $colonIdx -lt 32) {
        return $name.Substring(0, $colonIdx).Trim()
    }
    $id = [string](Get-Prop $Model 'id' '')
    $slashIdx = $id.IndexOf('/')
    if ($slashIdx -gt 0) {
        return $id.Substring(0, $slashIdx).TrimStart('~').Trim()
    }
    return ''
}

function Convert-OpenRouterTrends {
    param([object[]]$Rows = @())

    $dateSet = New-Object System.Collections.Generic.HashSet[string]
    $marketByDate = @{}
    $perModelByDate = @{}

    foreach ($row in $Rows) {
        if ($null -eq $row) { continue }
        $date = ([string](Get-Prop $row 'date' '')).Trim()
        $slug = ([string](Get-Prop $row 'model_permaslug' '')).Trim()
        if ([string]::IsNullOrEmpty($date) -or [string]::IsNullOrEmpty($slug)) { continue }

        $tokensDec = [decimal]0
        $rawTokens = ([string](Get-Prop $row 'total_tokens' '0')).Trim()
        if (-not [decimal]::TryParse($rawTokens, [System.Globalization.NumberStyles]::Integer, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tokensDec)) {
            $tokensDec = [decimal]0
        }
        if ($tokensDec -lt 0) { $tokensDec = [decimal]0 }

        [void]$dateSet.Add($date)
        if (-not $marketByDate.ContainsKey($date)) { $marketByDate[$date] = [decimal]0 }
        $marketByDate[$date] += $tokensDec

        if ($slug -eq 'other') { continue }

        if (-not $perModelByDate.ContainsKey($slug)) {
            $perModelByDate[$slug] = @{}
        }
        $mDates = $perModelByDate[$slug]
        if (-not $mDates.ContainsKey($date)) { $mDates[$date] = [decimal]0 }
        $mDates[$date] += $tokensDec
    }

    $dates = @($dateSet | Sort-Object)
    $totalMarketDec = [decimal]0
    foreach ($d in $dates) {
        $totalMarketDec += $marketByDate[$d]
    }

    $byPermaslug = @{}
    $rankedList = New-Object System.Collections.Generic.List[object]

    foreach ($slug in $perModelByDate.Keys) {
        $mDates = $perModelByDate[$slug]
        $totalDec = [decimal]0
        $series = New-Object System.Collections.Generic.List[double]
        $peak = 0.0

        foreach ($d in $dates) {
            $valDec = if ($mDates.ContainsKey($d)) { $mDates[$d] } else { [decimal]0 }
            $totalDec += $valDec
            $valNum = [double]$valDec
            $series.Add($valNum)
            if ($valNum -gt $peak) { $peak = $valNum }
        }

        $latest = if ($series.Count -gt 0) { $series[$series.Count - 1] } else { 0.0 }
        $trendDeltaPct = $null
        if ($series.Count -ge 2) {
            $winSize = [Math]::Min(7, [int][Math]::Floor($series.Count / 2))
            $recentSum = 0.0
            $prevSum = 0.0
            for ($i = $series.Count - $winSize; $i -lt $series.Count; $i++) {
                $recentSum += $series[$i]
            }
            for ($i = $series.Count - ($winSize * 2); $i -lt ($series.Count - $winSize); $i++) {
                $prevSum += $series[$i]
            }
            if ($prevSum -gt 0) {
                $trendDeltaPct = [Math]::Round((($recentSum - $prevSum) / $prevSum) * 100.0, 2)
            }
        }

        $sharePct = if ($totalMarketDec -gt 0) {
            [Math]::Round([double](($totalDec / $totalMarketDec) * 100), 2)
        }
        else {
            $null
        }

        $entry = @{
            permaslug      = $slug
            totalTokensDec = $totalDec
            totalTokens    = [double]$totalDec
            latestTokens   = $latest
            peakTokens     = $peak
            marketSharePct = $sharePct
            trendDeltaPct  = $trendDeltaPct
            dailySeries    = @($series.ToArray())
            rankByUsage    = $null
        }
        $byPermaslug[$slug] = $entry
        $rankedList.Add($entry)
    }

    $sorted = @($rankedList | Sort-Object -Property @{ Expression = { $_.totalTokensDec }; Descending = $true })
    for ($i = 0; $i -lt $sorted.Count; $i++) {
        $sorted[$i].rankByUsage = $i + 1
    }

    return @{
        dates             = $dates
        totalMarketTokens = [double]$totalMarketDec
        byPermaslug       = $byPermaslug
        ranked            = $sorted
    }
}

function New-CanonicalModelRecord {
    param(
        [string]$Key,
        [string]$DisplayName
    )
    return @{
        key     = $Key
        name    = if ([string]::IsNullOrWhiteSpace($DisplayName)) { $Key } else { $DisplayName }
        creator = ''
        releaseDate = $null
        sources = New-Object System.Collections.Generic.List[string]
        ids     = @{
            aaId                    = $null
            aaSlug                  = $null
            openrouterId            = $null
            openrouterCanonicalSlug = $null
            openrouterPermaslug     = $null
        }
        capabilities = @{
            intelligenceIndex   = $null
            codingIndex         = $null
            engineeringIndex    = $null
            agenticIndex        = $null
            mathIndex           = $null
            contextLength       = $null
            maxCompletionTokens = $null
            inputModalities     = @()
            outputModalities    = @()
            supportsReasoning   = $false
            supportsTools       = $false
        }
        pricing = @{
            inputPer1M       = $null
            outputPer1M      = $null
            blended3to1Per1M = $null
            cacheHitPer1M    = $null
            source           = $null
        }
        speed = @{
            outputTokensPerSec     = $null
            ttftSec                = $null
            timeToFirstAnswerSec   = $null
            endToEndSec            = $null
            meanOutputTokensPerSec = $null
        }
        usage = @{
            totalTokens    = 0.0
            latestTokens   = 0.0
            peakTokens     = 0.0
            marketSharePct = $null
            trendDeltaPct  = $null
            rankByUsage    = $null
            dailySeries    = @()
        }
        scores = @{
            intelligenceScore = $null
            speedScore        = $null
            valueScore        = $null
            usageScore        = $null
            overallScore      = $null
        }
    }
}

function Merge-ModelDatasets {
    param(
        [object[]]$AaModels = @(),
        [object[]]$OrModels = @(),
        [hashtable]$OrTrends = $null
    )

    $modelsByKey = @{}
    $orderedKeys = New-Object System.Collections.Generic.List[string]
    $exactLookup = @{}
    $normLookup = @{}

    $registerLookup = {
        param([string]$CanonicalKey, [string[]]$ExactAliases, [string[]]$NormAliases)
        foreach ($raw in $ExactAliases) {
            if (-not [string]::IsNullOrWhiteSpace($raw)) {
                $exact = $raw.Trim().ToLowerInvariant()
                if (-not $exactLookup.ContainsKey($exact)) { $exactLookup[$exact] = $CanonicalKey }
            }
        }
        foreach ($raw in $NormAliases) {
            $norm = Get-NormalizedModelKey -Raw $raw
            if (-not [string]::IsNullOrEmpty($norm) -and -not $normLookup.ContainsKey($norm)) {
                $normLookup[$norm] = $CanonicalKey
            }
        }
    }

    $findExistingKey = {
        param([string[]]$ExactCandidates, [string[]]$NormCandidates)
        foreach ($raw in $ExactCandidates) {
            if (-not [string]::IsNullOrWhiteSpace($raw)) {
                $exact = $raw.Trim().ToLowerInvariant()
                if ($exactLookup.ContainsKey($exact)) { return $exactLookup[$exact] }
            }
        }
        foreach ($raw in $NormCandidates) {
            $norm = Get-NormalizedModelKey -Raw $raw
            if (-not [string]::IsNullOrEmpty($norm) -and $normLookup.ContainsKey($norm)) {
                return $normLookup[$norm]
            }
        }
        return $null
    }

    foreach ($aa in $AaModels) {
        if ($null -eq $aa) { continue }
        $aaId = [string](Get-Prop $aa 'id' '')
        $aaSlug = [string](Get-Prop $aa 'slug' '')
        $aaName = [string](Get-Prop $aa 'name' '')
        $seed = Get-FirstNonEmpty @($aaSlug, $aaName, $aaId)
        $primaryKey = Get-NormalizedModelKey -Raw $seed
        if ([string]::IsNullOrEmpty($primaryKey)) { continue }

        if (-not $modelsByKey.ContainsKey($primaryKey)) {
            $modelsByKey[$primaryKey] = New-CanonicalModelRecord -Key $primaryKey -DisplayName (Get-FirstNonEmpty @($aaName, $aaSlug, $primaryKey))
            $orderedKeys.Add($primaryKey)
        }
        $rec = $modelsByKey[$primaryKey]
        if (-not ($rec.sources -contains 'artificial_analysis')) { $rec.sources.Add('artificial_analysis') }

        if (-not [string]::IsNullOrWhiteSpace($aaName)) { $rec.name = $aaName }
        $creatorObj = Get-Prop $aa 'model_creator'
        $creatorName = [string](Get-Prop $creatorObj 'name' '')
        if (-not [string]::IsNullOrWhiteSpace($creatorName)) { $rec.creator = $creatorName }
        $relDate = [string](Get-Prop $aa 'release_date' '')
        if (-not [string]::IsNullOrWhiteSpace($relDate)) { $rec.releaseDate = $relDate }
        if (-not [string]::IsNullOrWhiteSpace($aaId)) { $rec.ids.aaId = $aaId }
        if (-not [string]::IsNullOrWhiteSpace($aaSlug)) { $rec.ids.aaSlug = $aaSlug }

        $evals = Get-Prop $aa 'evaluations'
        $rec.capabilities.intelligenceIndex = ConvertTo-NullableDouble (Get-Prop $evals 'artificial_analysis_intelligence_index')
        $rec.capabilities.codingIndex = ConvertTo-NullableDouble (Get-Prop $evals 'artificial_analysis_coding_index')
        $rec.capabilities.engineeringIndex = ConvertTo-NullableDouble (Get-Prop $evals 'artificial_analysis_engineering_index')
        $rec.capabilities.agenticIndex = ConvertTo-NullableDouble (Get-Prop $evals 'artificial_analysis_agentic_index')
        $rec.capabilities.mathIndex = ConvertTo-NullableDouble (Get-Prop $evals 'artificial_analysis_math_index')

        $aaPricing = Get-Prop $aa 'pricing'
        $aaIn = ConvertTo-NullableDouble (Get-Prop $aaPricing 'price_1m_input_tokens')
        $aaOut = ConvertTo-NullableDouble (Get-Prop $aaPricing 'price_1m_output_tokens')
        $aaCache = ConvertTo-NullableDouble (Get-Prop $aaPricing 'price_1m_cache_hit_tokens')
        $aaBlended = ConvertTo-NullableDouble (Get-Prop $aaPricing 'price_1m_blended_3_to_1')
        if ($null -ne $aaIn -or $null -ne $aaOut) {
            $rec.pricing.inputPer1M = $aaIn
            $rec.pricing.outputPer1M = $aaOut
            $rec.pricing.cacheHitPer1M = $aaCache
            if ($null -ne $aaBlended) {
                $rec.pricing.blended3to1Per1M = $aaBlended
            }
            elseif ($null -ne $aaIn -and $null -ne $aaOut -and $aaIn -ge 0 -and $aaOut -ge 0) {
                $rec.pricing.blended3to1Per1M = [Math]::Round((3.0 * $aaIn + $aaOut) / 4.0, 4)
            }
            $rec.pricing.source = 'artificial_analysis'
        }

        $perf = Get-Prop $aa 'performance'
        $perfV3 = Get-Prop $aa 'performance_v3'
        $rec.speed.outputTokensPerSec = ConvertTo-NullableDouble (Get-Prop $perf 'median_output_tokens_per_second' (Get-Prop $aa 'median_output_tokens_per_second'))
        $rec.speed.ttftSec = ConvertTo-NullableDouble (Get-Prop $perf 'median_time_to_first_token_seconds' (Get-Prop $aa 'median_time_to_first_token_seconds'))
        $rec.speed.timeToFirstAnswerSec = ConvertTo-NullableDouble (Get-Prop $perf 'median_time_to_first_answer_token_seconds')
        $rec.speed.endToEndSec = ConvertTo-NullableDouble (Get-Prop $perf 'median_end_to_end_response_time_seconds')
        $rec.speed.meanOutputTokensPerSec = ConvertTo-NullableDouble (Get-Prop $perfV3 'mean_output_tokens_per_second')

        & $registerLookup $primaryKey @($aaId, $aaSlug, $aaName) @($aaSlug, $aaName)
    }

    foreach ($or in $OrModels) {
        if ($null -eq $or) { continue }
        $orId = [string](Get-Prop $or 'id' '')
        if ($orId.StartsWith('~')) { continue }

        $orCanonical = [string](Get-Prop $or 'canonical_slug' '')
        $orName = [string](Get-Prop $or 'name' '')
        $displayName = Remove-OpenRouterProviderPrefix -Name $orName
        $hasVariant = $orId.Contains(':')

        $exactCandidates = if ($hasVariant) { @($orId) } else { @($orId, $orCanonical) }
        $normCandidates = if ($hasVariant) { @() } else { @($orId, $orCanonical, $displayName) }

        $key = & $findExistingKey $exactCandidates $normCandidates
        if ([string]::IsNullOrEmpty($key)) {
            if (-not [string]::IsNullOrWhiteSpace($orId)) {
                $key = $orId.Trim().ToLowerInvariant()
            }
            else {
                $key = Get-NormalizedModelKey -Raw (Get-FirstNonEmpty @($orCanonical, $displayName, $orName))
            }
        }
        if ([string]::IsNullOrEmpty($key)) { continue }

        if (-not $modelsByKey.ContainsKey($key)) {
            $modelsByKey[$key] = New-CanonicalModelRecord -Key $key -DisplayName (Get-FirstNonEmpty @($displayName, $orId, $key))
            $orderedKeys.Add($key)
        }
        $rec = $modelsByKey[$key]
        if (-not ($rec.sources -contains 'openrouter_catalog')) { $rec.sources.Add('openrouter_catalog') }

        if ([string]::IsNullOrWhiteSpace($rec.creator)) {
            $rec.creator = Get-OpenRouterCreator -Model $or
        }
        if ([string]::IsNullOrWhiteSpace($rec.releaseDate)) {
            $createdSec = ConvertTo-NullableDouble (Get-Prop $or 'created')
            if ($null -ne $createdSec -and $createdSec -gt 0) {
                $rec.releaseDate = ([DateTimeOffset]::FromUnixTimeSeconds([int64]$createdSec)).UtcDateTime.ToString('yyyy-MM-dd')
            }
        }

        if ($null -eq $rec.ids.openrouterId -and -not [string]::IsNullOrWhiteSpace($orId)) {
            $rec.ids.openrouterId = $orId
        }
        if ($null -eq $rec.ids.openrouterCanonicalSlug -and -not [string]::IsNullOrWhiteSpace($orCanonical)) {
            $rec.ids.openrouterCanonicalSlug = $orCanonical
        }

        $topProvider = Get-Prop $or 'top_provider'
        $ctxLen = ConvertTo-NullableDouble (Get-Prop $or 'context_length' (Get-Prop $topProvider 'context_length'))
        if ($null -ne $ctxLen -and ($null -eq $rec.capabilities.contextLength -or $ctxLen -gt $rec.capabilities.contextLength)) {
            $rec.capabilities.contextLength = $ctxLen
        }
        $maxComp = ConvertTo-NullableDouble (Get-Prop $topProvider 'max_completion_tokens')
        if ($null -ne $maxComp -and $null -eq $rec.capabilities.maxCompletionTokens) {
            $rec.capabilities.maxCompletionTokens = $maxComp
        }

        $arch = Get-Prop $or 'architecture'
        $inMod = Get-Prop $arch 'input_modalities'
        if ($null -ne $inMod -and $rec.capabilities.inputModalities.Count -eq 0) {
            $rec.capabilities.inputModalities = @($inMod)
        }
        $outMod = Get-Prop $arch 'output_modalities'
        if ($null -ne $outMod -and $rec.capabilities.outputModalities.Count -eq 0) {
            $rec.capabilities.outputModalities = @($outMod)
        }

        $supParams = Get-Prop $or 'supported_parameters'
        if ($null -ne $supParams) {
            $paramArr = @($supParams)
            if (($paramArr -contains 'reasoning') -or ($paramArr -contains 'include_reasoning')) {
                $rec.capabilities.supportsReasoning = $true
            }
            if ($paramArr -contains 'tools') {
                $rec.capabilities.supportsTools = $true
            }
        }

        $orPricing = Get-Prop $or 'pricing'
        if ($null -eq $rec.pricing.source -and $null -ne $orPricing) {
            $promptTok = ConvertTo-NullableDouble (Get-Prop $orPricing 'prompt')
            $compTok = ConvertTo-NullableDouble (Get-Prop $orPricing 'completion')
            $cacheTok = ConvertTo-NullableDouble (Get-Prop $orPricing 'input_cache_read')
            $in1M = if ($null -ne $promptTok -and $promptTok -ge 0) { [Math]::Round($promptTok * 1000000.0, 4) } else { $null }
            $out1M = if ($null -ne $compTok -and $compTok -ge 0) { [Math]::Round($compTok * 1000000.0, 4) } else { $null }
            $cache1M = if ($null -ne $cacheTok -and $cacheTok -ge 0) { [Math]::Round($cacheTok * 1000000.0, 4) } else { $null }

            if ($null -ne $in1M -or $null -ne $out1M) {
                $rec.pricing.inputPer1M = $in1M
                $rec.pricing.outputPer1M = $out1M
                $rec.pricing.cacheHitPer1M = $cache1M
                if ($null -ne $in1M -and $null -ne $out1M) {
                    $rec.pricing.blended3to1Per1M = [Math]::Round((3.0 * $in1M + $out1M) / 4.0, 4)
                }
                $rec.pricing.source = 'openrouter_catalog'
            }
        }

        & $registerLookup $key $exactCandidates $normCandidates
    }

    if ($null -ne $OrTrends -and $null -ne $OrTrends.ranked) {
        foreach ($trend in $OrTrends.ranked) {
            $slug = [string]$trend.permaslug
            $key = & $findExistingKey @($slug) @($slug)
            if ([string]::IsNullOrEmpty($key)) {
                $key = $slug.ToLowerInvariant()
            }
            if ([string]::IsNullOrEmpty($key)) { continue }

            if (-not $modelsByKey.ContainsKey($key)) {
                $recNew = New-CanonicalModelRecord -Key $key -DisplayName $slug
                if ($slug.Contains('/')) {
                    $recNew.creator = $slug.Substring(0, $slug.IndexOf('/'))
                }
                $modelsByKey[$key] = $recNew
                $orderedKeys.Add($key)
            }
            $rec = $modelsByKey[$key]
            if (-not ($rec.sources -contains 'openrouter_rankings')) { $rec.sources.Add('openrouter_rankings') }
            if ($null -eq $rec.ids.openrouterPermaslug) { $rec.ids.openrouterPermaslug = $slug }

            if ($trend.totalTokens -gt $rec.usage.totalTokens) {
                $rec.usage.totalTokens = $trend.totalTokens
                $rec.usage.latestTokens = $trend.latestTokens
                $rec.usage.peakTokens = $trend.peakTokens
                $rec.usage.marketSharePct = $trend.marketSharePct
                $rec.usage.trendDeltaPct = $trend.trendDeltaPct
                $rec.usage.rankByUsage = $trend.rankByUsage
                $rec.usage.dailySeries = @($trend.dailySeries)
            }

            & $registerLookup $key @($slug) @($slug)
        }
    }

    $result = New-Object System.Collections.Generic.List[object]
    foreach ($k in $orderedKeys) {
        $result.Add($modelsByKey[$k])
    }
    return @($result.ToArray())
}

function Set-NormalizedScores {
    param(
        [object[]]$Models,
        [scriptblock]$Extractor,
        [string]$ScoreField
    )
    $pairs = New-Object System.Collections.Generic.List[object]
    $min = [double]::PositiveInfinity
    $max = [double]::NegativeInfinity

    foreach ($m in $Models) {
        $val = & $Extractor $m
        if ($null -ne $val) {
            $d = [double]$val
            if (-not [double]::IsNaN($d) -and -not [double]::IsInfinity($d)) {
                $pairs.Add(@{ model = $m; val = $d })
                if ($d -lt $min) { $min = $d }
                if ($d -gt $max) { $max = $d }
            }
        }
    }

    if ($pairs.Count -eq 0) { return }
    foreach ($p in $pairs) {
        $norm = if ($max -eq $min) { 100.0 } else { (($p.val - $min) / ($max - $min)) * 100.0 }
        $p.model.scores[$ScoreField] = [Math]::Round($norm, 1)
    }
}

function Get-CodingScoreInfo {
    param([hashtable]$Model)
    if ($null -ne $Model.capabilities.codingIndex) {
        return @{ value = $Model.capabilities.codingIndex; label = 'Code' }
    }
    if ($null -ne $Model.capabilities.engineeringIndex) {
        return @{ value = $Model.capabilities.engineeringIndex; label = 'Eng' }
    }
    return $null
}

function Invoke-ModelRanking {
    param(
        [object[]]$Models = @(),
        [string]$Sort = 'coding',
        [int]$Limit = 15
    )

    Set-NormalizedScores -Models $Models -Extractor { param($m) $m.capabilities.intelligenceIndex } -ScoreField 'intelligenceScore'
    Set-NormalizedScores -Models $Models -Extractor { param($m) $m.speed.outputTokensPerSec } -ScoreField 'speedScore'
    Set-NormalizedScores -Models $Models -Extractor {
        param($m)
        $intel = $m.capabilities.intelligenceIndex
        $price = $m.pricing.blended3to1Per1M
        if ($null -eq $intel -or $intel -le 0 -or $null -eq $price -or $price -lt 0) { return $null }
        return ($intel / [Math]::Log(1.0 + $price + 0.1))
    } -ScoreField 'valueScore'
    Set-NormalizedScores -Models $Models -Extractor {
        param($m)
        if ($m.usage.totalTokens -gt 0) { return [Math]::Log10($m.usage.totalTokens + 1.0) }
        return $null
    } -ScoreField 'usageScore'

    $weights = @(
        @{ field = 'intelligenceScore'; weight = 0.45 },
        @{ field = 'usageScore'; weight = 0.25 },
        @{ field = 'valueScore'; weight = 0.15 },
        @{ field = 'speedScore'; weight = 0.15 }
    )

    foreach ($m in $Models) {
        $weightedSum = 0.0
        $activeWeight = 0.0
        foreach ($w in $weights) {
            $sc = $m.scores[$w.field]
            if ($null -ne $sc) {
                $weightedSum += ([double]$sc) * $w.weight
                $activeWeight += $w.weight
            }
        }
        $m.scores.overallScore = if ($activeWeight -gt 0) { [Math]::Round($weightedSum / $activeWeight, 1) } else { $null }
    }

    $sortSlice = {
        param([scriptblock]$Getter, [scriptblock]$Filter = { param($x) $true })
        $filtered = New-Object System.Collections.Generic.List[object]
        foreach ($m in $Models) {
            if (-not (& $Filter $m)) { continue }
            $v = & $Getter $m
            if ($null -ne $v) {
                $filtered.Add(@{ model = $m; val = [double]$v })
            }
        }
        $ordered = @($filtered | Sort-Object -Property @{ Expression = { $_.val }; Descending = $true })
        $out = New-Object System.Collections.Generic.List[object]
        $take = [Math]::Min($Limit, $ordered.Count)
        for ($i = 0; $i -lt $take; $i++) {
            $out.Add($ordered[$i].model)
        }
        return @($out.ToArray())
    }

    $leaderboards = @{
        overall      = & $sortSlice { param($m) $m.scores.overallScore }
        intelligence = & $sortSlice { param($m) $m.capabilities.intelligenceIndex }
        coding       = & $sortSlice {
            param($m)
            $info = Get-CodingScoreInfo -Model $m
            if ($null -ne $info) { return $info.value }
            return $null
        }
        agentic      = & $sortSlice { param($m) $m.capabilities.agenticIndex }
        speed        = & $sortSlice { param($m) $m.speed.outputTokensPerSec }
        value        = & $sortSlice { param($m) $m.scores.valueScore }
        usage        = & $sortSlice { param($m) $m.usage.totalTokens } { param($m) $m.usage.totalTokens -gt 0 }
        trending     = & $sortSlice { param($m) $m.usage.trendDeltaPct } { param($m) ($m.usage.totalTokens -gt 0) -and ($null -ne $m.usage.trendDeltaPct) }
        context      = & $sortSlice { param($m) $m.capabilities.contextLength }
    }

    $hasCoding = $leaderboards.coding.Count -gt 0
    $hasAA = $leaderboards.intelligence.Count -gt 0
    $hasUsage = $leaderboards.usage.Count -gt 0
    $effectiveSort = if ($Sort -ne 'auto') {
        $Sort
    }
    elseif ($hasCoding) {
        'coding'
    }
    elseif ($hasAA -and $hasUsage) {
        'overall'
    }
    elseif ($hasAA) {
        'intelligence'
    }
    elseif ($hasUsage) {
        'usage'
    }
    else {
        'context'
    }

    if (-not $leaderboards.ContainsKey($effectiveSort) -or $leaderboards[$effectiveSort].Count -eq 0) {
        foreach ($fallbackKey in @('coding', 'intelligence', 'overall', 'speed', 'value', 'usage', 'trending', 'context')) {
            if ($leaderboards.ContainsKey($fallbackKey) -and $leaderboards[$fallbackKey].Count -gt 0) {
                $effectiveSort = $fallbackKey
                break
            }
        }
    }

    $activeList = if ($leaderboards.ContainsKey($effectiveSort)) { $leaderboards[$effectiveSort] } else { $leaderboards.overall }

    return @{
        effectiveSort = $effectiveSort
        models        = $Models
        activeList    = @($activeList)
        leaderboards  = $leaderboards
    }
}

function Format-CompactNumber {
    param(
        [object]$Value,
        [string]$Suffix = ''
    )
    if ($null -eq $Value) { return '-' }
    $num = [double]$Value
    if ($num -le 0) { return '-' }
    if ($num -ge 1e12) { return "$($num / 1e12 | ForEach-Object { $_.ToString('F2') })T$Suffix" }
    if ($num -ge 1e9) { return "$($num / 1e9 | ForEach-Object { $_.ToString('F2') })B$Suffix" }
    if ($num -ge 1e6) { return "$($num / 1e6 | ForEach-Object { $_.ToString('F1') })M$Suffix" }
    if ($num -ge 1e3) { return "$($num / 1e3 | ForEach-Object { $_.ToString('F0') })K$Suffix" }
    return "$($num.ToString('F0'))$Suffix"
}

function Format-PriceUsd {
    param([object]$Value)
    if ($null -eq $Value) { return '-' }
    $num = [double]$Value
    if ($num -eq 0) { return '$0' }
    if ($num -lt 0.1) { return "`$$($num.ToString('F3'))" }
    return "`$$($num.ToString('F2'))"
}

function Format-TrendPct {
    param([object]$Value)
    if ($null -eq $Value) { return '-' }
    $num = [double]$Value
    if ($num -gt 0) { return "+$($num.ToString('F1'))%" }
    return "$($num.ToString('F1'))%"
}

function Get-ModelExternalUrl {
    param([hashtable]$Model)
    if (-not [string]::IsNullOrWhiteSpace($Model.ids.openrouterId)) {
        return "https://openrouter.ai/$($Model.ids.openrouterId)"
    }
    if (-not [string]::IsNullOrWhiteSpace($Model.ids.openrouterPermaslug)) {
        return "https://openrouter.ai/$($Model.ids.openrouterPermaslug)"
    }
    if (-not [string]::IsNullOrWhiteSpace($Model.ids.aaSlug)) {
        return "https://artificialanalysis.ai/models/$($Model.ids.aaSlug)"
    }
    return $null
}

function Build-ModelTooltip {
    param([hashtable]$Model)

    $items = New-Object System.Collections.Generic.List[object]
    if (-not [string]::IsNullOrWhiteSpace($Model.creator)) {
        $items.Add(@{ label = '厂商'; value = $Model.creator })
    }
    if (-not [string]::IsNullOrWhiteSpace($Model.releaseDate)) {
        $items.Add(@{ label = '发布日期'; value = $Model.releaseDate })
    }
    if ($null -ne $Model.scores.overallScore) {
        $items.Add(@{ label = '综合评分'; value = "$($Model.scores.overallScore)" })
    }
    if ($null -ne $Model.capabilities.intelligenceIndex) {
        $items.Add(@{ label = 'Intelligence'; value = "$($Model.capabilities.intelligenceIndex)" })
    }
    if ($null -ne $Model.capabilities.codingIndex) {
        $items.Add(@{ label = 'Coding'; value = "$($Model.capabilities.codingIndex)" })
    }
    if ($null -ne $Model.capabilities.engineeringIndex) {
        $items.Add(@{ label = 'Engineering (编程/工程)'; value = "$($Model.capabilities.engineeringIndex)" })
    }
    if ($null -ne $Model.capabilities.agenticIndex) {
        $items.Add(@{ label = 'Agentic'; value = "$($Model.capabilities.agenticIndex)" })
    }
    if ($null -ne $Model.speed.outputTokensPerSec) {
        $items.Add(@{ label = '输出速度'; value = "$($Model.speed.outputTokensPerSec.ToString('F1')) tok/s" })
    }
    if ($null -ne $Model.speed.ttftSec) {
        $items.Add(@{ label = '首字延迟'; value = "$($Model.speed.ttftSec.ToString('F2')) s" })
    }
    if ($null -ne $Model.pricing.inputPer1M -or $null -ne $Model.pricing.outputPer1M) {
        $inTxt = Format-PriceUsd $Model.pricing.inputPer1M
        $outTxt = Format-PriceUsd $Model.pricing.outputPer1M
        $items.Add(@{ label = '价格 (/1M)'; value = "入 $inTxt / 出 $outTxt" })
    }
    if ($null -ne $Model.pricing.blended3to1Per1M) {
        $items.Add(@{ label = '均价 (3:1)'; value = Format-PriceUsd $Model.pricing.blended3to1Per1M })
    }
    if ($null -ne $Model.capabilities.contextLength) {
        $items.Add(@{ label = '上下文'; value = Format-CompactNumber $Model.capabilities.contextLength })
    }
    if ($Model.usage.totalTokens -gt 0) {
        $items.Add(@{ label = 'OpenRouter 用量'; value = "$(Format-CompactNumber $Model.usage.totalTokens ' tok') (占比 $($Model.usage.marketSharePct)%)" })
    }
    if ($null -ne $Model.usage.trendDeltaPct) {
        $items.Add(@{ label = '近期趋势'; value = Format-TrendPct $Model.usage.trendDeltaPct })
    }
    if ($Model.sources.Count -gt 0) {
        $items.Add(@{ label = '数据源'; value = ($Model.sources -join ', ') })
    }

    return @{
        title = $Model.name
        items = @($items.ToArray())
    }
}

function Get-PrimaryTagAndTone {
    param(
        [hashtable]$Model,
        [string]$EffectiveSort
    )
    switch ($EffectiveSort) {
        'intelligence' {
            return @{ tag = "Intel $($Model.capabilities.intelligenceIndex)"; tone = 'ok' }
        }
        'coding' {
            $info = Get-CodingScoreInfo -Model $Model
            if ($null -ne $info) {
                return @{ tag = "$($info.label) $($info.value)"; tone = 'ok' }
            }
            return @{ tag = '-'; tone = 'info' }
        }
        'agentic' {
            return @{ tag = "Agent $($Model.capabilities.agenticIndex)"; tone = 'ok' }
        }
        'speed' {
            return @{ tag = "$($Model.speed.outputTokensPerSec.ToString('F0')) tok/s"; tone = 'info' }
        }
        'value' {
            return @{ tag = "性价比 $($Model.scores.valueScore)"; tone = 'ok' }
        }
        'usage' {
            return @{ tag = "占比 $($Model.usage.marketSharePct)%"; tone = 'info' }
        }
        'trending' {
            $tTone = if ($Model.usage.trendDeltaPct -ge 0) { 'ok' } else { 'warn' }
            return @{ tag = Format-TrendPct $Model.usage.trendDeltaPct; tone = $tTone }
        }
        'context' {
            return @{ tag = "Ctx $(Format-CompactNumber $Model.capabilities.contextLength)"; tone = 'info' }
        }
        default {
            if ($null -ne $Model.scores.overallScore) {
                return @{ tag = "综合 $($Model.scores.overallScore)"; tone = 'ok' }
            }
            return @{ tag = "Ctx $(Format-CompactNumber $Model.capabilities.contextLength)"; tone = 'info' }
        }
    }
}

function Build-LeaderboardBlock {
    param(
        [object[]]$Models = @(),
        [string]$SortKey = 'coding',
        [string]$View = 'list'
    )

    if ($View -eq 'table') {
        $metricHeader = switch ($SortKey) {
            'coding'       { '编程/工程' }
            'intelligence' { 'Intel' }
            'overall'      { '综合' }
            'agentic'      { 'Agent' }
            'speed'        { '速度(tok/s)' }
            'value'        { '性价比' }
            'usage'        { '用量' }
            'trending'     { '趋势' }
            'context'      { '上下文' }
            default        { 'Intel' }
        }

        $rows = New-Object System.Collections.Generic.List[object]
        for ($i = 0; $i -lt $Models.Count; $i++) {
            $m = $Models[$i]
            $metricVal = switch ($SortKey) {
                'coding' {
                    $info = Get-CodingScoreInfo -Model $m
                    if ($null -ne $info) { "$($info.value)" } else { '-' }
                }
                'intelligence' {
                    if ($null -ne $m.capabilities.intelligenceIndex) { "$($m.capabilities.intelligenceIndex)" } else { '-' }
                }
                'overall' {
                    if ($null -ne $m.scores.overallScore) { "$($m.scores.overallScore)" } else { '-' }
                }
                'agentic' {
                    if ($null -ne $m.capabilities.agenticIndex) { "$($m.capabilities.agenticIndex)" } else { '-' }
                }
                'speed' {
                    if ($null -ne $m.speed.outputTokensPerSec) { $m.speed.outputTokensPerSec.ToString('F0') } else { '-' }
                }
                'value' {
                    if ($null -ne $m.scores.valueScore) { "$($m.scores.valueScore)" } else { '-' }
                }
                'usage' {
                    if ($m.usage.totalTokens -gt 0) { Format-CompactNumber $m.usage.totalTokens } else { '-' }
                }
                'trending' {
                    Format-TrendPct $m.usage.trendDeltaPct
                }
                'context' {
                    Format-CompactNumber $m.capabilities.contextLength
                }
                default {
                    if ($null -ne $m.capabilities.intelligenceIndex) { "$($m.capabilities.intelligenceIndex)" } else { '-' }
                }
            }

            $priceVal = Format-PriceUsd $m.pricing.blended3to1Per1M
            $shareOrCtx = if ($null -ne $m.usage.marketSharePct) {
                "$($m.usage.marketSharePct)% ($(Format-TrendPct $m.usage.trendDeltaPct))"
            }
            elseif ($SortKey -ne 'speed' -and $null -ne $m.speed.outputTokensPerSec) {
                "$($m.speed.outputTokensPerSec.ToString('F0')) tok/s"
            }
            else {
                Format-CompactNumber $m.capabilities.contextLength
            }

            $rows.Add([object[]]@(
                ($i + 1),
                $m.name,
                $(if ([string]::IsNullOrWhiteSpace($m.creator)) { '-' } else { $m.creator }),
                $metricVal,
                $priceVal,
                $shareOrCtx
            ))
        }
        return @{
            type    = 'table'
            columns = @('#', '模型', '厂商', $metricHeader, '均价(/1M)', '速/上下文/占比')
            rows    = @($rows.ToArray())
        }
    }

    $listItems = New-Object System.Collections.Generic.List[object]
    for ($i = 0; $i -lt $Models.Count; $i++) {
        $m = $Models[$i]
        $subParts = New-Object System.Collections.Generic.List[string]
        if (-not [string]::IsNullOrWhiteSpace($m.creator)) { $subParts.Add($m.creator) }
        $codingInfo = Get-CodingScoreInfo -Model $m
        if ($SortKey -ne 'coding' -and $null -ne $codingInfo) {
            $subParts.Add("$($codingInfo.label) $($codingInfo.value)")
        }
        if ($SortKey -ne 'intelligence' -and $null -ne $m.capabilities.intelligenceIndex) {
            $subParts.Add("Intel $($m.capabilities.intelligenceIndex)")
        }
        if ($SortKey -ne 'speed' -and $null -ne $m.speed.outputTokensPerSec) {
            $subParts.Add("$($m.speed.outputTokensPerSec.ToString('F0')) tok/s")
        }
        if ($null -ne $m.pricing.blended3to1Per1M) {
            $subParts.Add("$(Format-PriceUsd $m.pricing.blended3to1Per1M)/1M")
        }
        if ($m.usage.totalTokens -gt 0) {
            $subParts.Add("占比 $($m.usage.marketSharePct)%")
        }
        if ($SortKey -ne 'context' -and $null -ne $m.capabilities.contextLength -and $m.usage.totalTokens -eq 0) {
            $subParts.Add("Ctx $(Format-CompactNumber $m.capabilities.contextLength)")
        }

        $tagInfo = Get-PrimaryTagAndTone -Model $m -EffectiveSort $SortKey
        $timeText = if ($null -ne $m.usage.trendDeltaPct -and $SortKey -ne 'trending') {
            Format-TrendPct $m.usage.trendDeltaPct
        }
        elseif ($null -ne $m.pricing.blended3to1Per1M) {
            "$(Format-PriceUsd $m.pricing.blended3to1Per1M)/1M"
        }
        else {
            $null
        }

        $itemObj = @{
            title    = "#$($i + 1) $($m.name)"
            subtitle = if ($subParts.Count -gt 0) { ($subParts -join ' · ') } else { $m.key }
            tag      = $tagInfo.tag
            tone     = $tagInfo.tone
            tooltip  = Build-ModelTooltip -Model $m
        }
        if (-not [string]::IsNullOrWhiteSpace($timeText)) {
            $itemObj.time = $timeText
        }
        $extUrl = Get-ModelExternalUrl -Model $m
        if (-not [string]::IsNullOrWhiteSpace($extUrl)) {
            $itemObj.url = $extUrl
        }
        $listItems.Add($itemObj)
    }

    return @{
        type  = 'list'
        items = @($listItems.ToArray())
    }
}

function Build-ShibaPlanPayload {
    param(
        [hashtable]$Config,
        [hashtable]$Sources,
        [hashtable]$Trends,
        [hashtable]$Ranked
    )

    $aaStatus = $Sources.artificialAnalysis.status
    $orCatStatus = $Sources.openrouterCatalog.status
    $orRankStatus = $Sources.openrouterRankings.status

    $missingHints = New-Object System.Collections.Generic.List[string]
    if ($aaStatus -eq 'skipped_no_key') { $missingHints.Add('aa_api_key') }
    if ($orRankStatus -eq 'skipped_no_key') { $missingHints.Add('openrouter_api_key') }

    $errorCount = 0
    if ($aaStatus -eq 'error') { $errorCount++ }
    if ($orCatStatus -eq 'error') { $errorCount++ }
    if ($orRankStatus -eq 'error') { $errorCount++ }

    $overallStatus = if ($Ranked.models.Count -eq 0 -and $errorCount -gt 0) {
        'error'
    }
    elseif ($errorCount -gt 0 -or $Config.Warnings.Count -gt 0 -or ($aaStatus -eq 'skipped_no_key' -and $orRankStatus -eq 'skipped_no_key')) {
        'warn'
    }
    else {
        'ok'
    }

    $sortLabels = @{
        overall      = '综合榜'
        intelligence = '能力榜'
        coding       = '编程榜'
        agentic      = 'Agent榜'
        usage        = '用量榜'
        trending     = '趋势榜'
        speed        = '速度榜'
        value        = '性价比'
        context      = '上下文'
    }
    $badgeText = if ($sortLabels.ContainsKey($Ranked.effectiveSort)) { $sortLabels[$Ranked.effectiveSort] } else { '排行榜' }

    $metrics = New-Object System.Collections.Generic.List[object]

    $topCoding = if ($Ranked.leaderboards.coding.Count -gt 0) { $Ranked.leaderboards.coding[0] } else { $null }
    $topIntel = if ($Ranked.leaderboards.intelligence.Count -gt 0) { $Ranked.leaderboards.intelligence[0] } else { $null }
    $topUsage = if ($Ranked.leaderboards.usage.Count -gt 0) { $Ranked.leaderboards.usage[0] } else { $null }
    $topTrending = if ($Ranked.leaderboards.trending.Count -gt 0) { $Ranked.leaderboards.trending[0] } else { $null }
    $topActive = if ($Ranked.activeList.Count -gt 0) { $Ranked.activeList[0] } else { $null }

    if ($null -ne $topCoding) {
        $topCodingInfo = Get-CodingScoreInfo -Model $topCoding
        $metrics.Add(@{
            label   = '编程榜首'
            value   = if ($null -ne $topCodingInfo) { $topCodingInfo.value } else { '-' }
            trend   = $topCoding.name
            tone    = 'ok'
            tooltip = Build-ModelTooltip -Model $topCoding
        })
    }

    if ($null -ne $topIntel) {
        $metrics.Add(@{
            label   = '能力榜首'
            value   = $topIntel.capabilities.intelligenceIndex
            trend   = $topIntel.name
            tone    = 'ok'
            tooltip = Build-ModelTooltip -Model $topIntel
        })
    }
    elseif ($null -ne $topActive -and $null -eq $topCoding) {
        $metrics.Add(@{
            label   = '长上下文'
            value   = Format-CompactNumber $topActive.capabilities.contextLength
            trend   = $topActive.name
            tone    = 'info'
            tooltip = Build-ModelTooltip -Model $topActive
        })
    }

    if ($null -ne $topUsage) {
        $usageMetric = @{
            label   = '用量榜首'
            value   = "$($topUsage.usage.marketSharePct)"
            unit    = '%'
            trend   = $topUsage.name
            tone    = 'info'
            tooltip = Build-ModelTooltip -Model $topUsage
        }
        if ($topUsage.usage.dailySeries.Count -ge 2) {
            $usageMetric.sparkline = @($topUsage.usage.dailySeries)
        }
        $metrics.Add($usageMetric)
    }

    if ($null -ne $topTrending) {
        $trendMetric = @{
            label   = '上升最快'
            value   = Format-TrendPct $topTrending.usage.trendDeltaPct
            trend   = $topTrending.name
            tone    = if ($topTrending.usage.trendDeltaPct -ge 0) { 'ok' } else { 'warn' }
            tooltip = Build-ModelTooltip -Model $topTrending
        }
        if ($topTrending.usage.dailySeries.Count -ge 2) {
            $trendMetric.sparkline = @($topTrending.usage.dailySeries)
        }
        $metrics.Add($trendMetric)
    }

    if ($aaStatus -eq 'skipped_no_key' -and $orRankStatus -eq 'skipped_no_key') {
        $metrics.Add(@{
            label   = '待配置 Key'
            value   = $missingHints.Count
            unit    = '项'
            trend   = ($missingHints -join ' · ')
            tone    = 'warn'
            tooltip = @{
                title = '在卡片「自定义参数」中配置'
                items = @(
                    @{ label = 'aa_api_key'; value = 'artificialanalysis.ai/insights' }
                    @{ label = 'openrouter_api_key'; value = 'openrouter.ai/settings/keys' }
                    @{ label = '可选参数'; value = 'sort / limit / days / category / view' }
                )
            }
        })
    }
    else {
        $metrics.Add(@{
            label = '收录模型'
            value = $Ranked.models.Count
            unit  = '个'
            trend = "$badgeText Top $($Ranked.activeList.Count)"
            tone  = 'ok'
        })
    }

    $blocks = New-Object System.Collections.Generic.List[object]
    $blocks.Add(@{
        type  = 'metrics'
        title = '数据概览'
        items = @($metrics.ToArray())
    })

    $tabSpecs = @(
        @{ key = 'coding'; label = '编程' }
        @{ key = 'intelligence'; label = '能力' }
        @{ key = 'overall'; label = '综合' }
        @{ key = 'agentic'; label = 'Agent' }
        @{ key = 'speed'; label = '速度' }
        @{ key = 'value'; label = '性价比' }
        @{ key = 'usage'; label = '用量' }
        @{ key = 'trending'; label = '趋势' }
        @{ key = 'context'; label = '上下文' }
    )

    $tabEntries = New-Object System.Collections.Generic.List[object]
    $hasTrendingTab = $false
    foreach ($spec in $tabSpecs) {
        $dimKey = $spec.key
        if (-not $Ranked.leaderboards.ContainsKey($dimKey)) { continue }
        $dimList = @($Ranked.leaderboards[$dimKey])
        if ($dimList.Count -eq 0) { continue }
        if ($dimKey -eq 'trending') { $hasTrendingTab = $true }
        $tabBlock = Build-LeaderboardBlock -Models $dimList -SortKey $dimKey -View $Config.View
        $tabEntries.Add(@{
            id     = $dimKey
            label  = $spec.label
            badge  = "$($dimList.Count)"
            blocks = [object[]]@($tabBlock)
        })
    }

    if ($tabEntries.Count -gt 0) {
        $defaultTabId = $Ranked.effectiveSort
        $hasDefault = $false
        foreach ($te in $tabEntries) {
            if ($te.id -eq $defaultTabId) {
                $hasDefault = $true
                break
            }
        }
        if (-not $hasDefault) {
            $defaultTabId = $tabEntries[0].id
        }
        $blocks.Add(@{
            type       = 'tabs'
            defaultTab = $defaultTabId
            tabs       = [object[]]@($tabEntries.ToArray())
        })
    }
    else {
        $fallbackBlock = Build-LeaderboardBlock -Models $Ranked.activeList -SortKey $Ranked.effectiveSort -View $Config.View
        $fallbackBlock.title = "AI 模型$badgeText"
        $blocks.Add($fallbackBlock)
    }

    if ($Ranked.leaderboards.trending.Count -gt 0 -and -not $hasTrendingTab -and $Ranked.effectiveSort -ne 'trending') {
        $trendItems = New-Object System.Collections.Generic.List[object]
        $takeTrend = [Math]::Min(4, $Ranked.leaderboards.trending.Count)
        for ($i = 0; $i -lt $takeTrend; $i++) {
            $tm = $Ranked.leaderboards.trending[$i]
            $tObj = @{
                title    = $tm.name
                subtitle = "用量 $(Format-CompactNumber $tm.usage.totalTokens ' tok') · 占比 $($tm.usage.marketSharePct)%"
                tag      = Format-TrendPct $tm.usage.trendDeltaPct
                tone     = if ($tm.usage.trendDeltaPct -ge 0) { 'ok' } else { 'warn' }
                tooltip  = Build-ModelTooltip -Model $tm
            }
            $tUrl = Get-ModelExternalUrl -Model $tm
            if (-not [string]::IsNullOrWhiteSpace($tUrl)) { $tObj.url = $tUrl }
            $trendItems.Add($tObj)
        }
        $blocks.Add(@{
            type  = 'list'
            title = '近期热门上升 (OpenRouter)'
            items = @($trendItems.ToArray())
        })
    }

    $subtitleParts = New-Object System.Collections.Generic.List[string]
    if ($aaStatus -eq 'ok') { $subtitleParts.Add("AA: $($Sources.artificialAnalysis.count)") }
    if ($orCatStatus -eq 'ok') { $subtitleParts.Add("OR目录: $($Sources.openrouterCatalog.count)") }
    if ($orRankStatus -eq 'ok') { $subtitleParts.Add("OR趋势: $($Trends.dates.Count)天") }
    elseif ($orRankStatus -eq 'skipped_no_key') { $subtitleParts.Add('OR趋势: 未配Key') }
    if (-not [string]::IsNullOrWhiteSpace($Sources.openrouterRankings.attribution)) {
        $subtitleParts.Add($Sources.openrouterRankings.attribution)
    }

    if ($errorCount -gt 0) {
        $errLines = New-Object System.Collections.Generic.List[string]
        if ($aaStatus -eq 'error') { $errLines.Add("AA: $($Sources.artificialAnalysis.error)") }
        if ($orCatStatus -eq 'error') { $errLines.Add("OR目录: $($Sources.openrouterCatalog.error)") }
        if ($orRankStatus -eq 'error') { $errLines.Add("OR趋势: $($Sources.openrouterRankings.error)") }
        $subtitleParts.Add($errLines -join ' | ')
    }

    return @{
        schema    = 'shibaplan-info/v1'
        status    = $overallStatus
        title     = 'AI 模型能力与热门趋势'
        subtitle  = if ($subtitleParts.Count -gt 0) { ($subtitleParts -join ' · ') } else { 'Artificial Analysis + OpenRouter' }
        badge     = $badgeText
        updatedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
        blocks    = [object[]]@($blocks.ToArray())
        actions   = @(
            @{ label = 'Artificial Analysis'; openUrl = 'https://artificialanalysis.ai/leaderboards/models' }
            @{ label = 'OpenRouter Rankings'; openUrl = 'https://openrouter.ai/rankings' }
        )
    }
}

function Invoke-Main {
    try {
        $config = Resolve-ScriptConfig `
            -CliAaApiKey $AaApiKey `
            -CliOpenRouterApiKey $OpenRouterApiKey `
            -CliSort $Sort `
            -CliLimit $Limit `
            -CliDays $Days `
            -CliPeriod $Period `
            -CliCategory $Category `
            -CliModality $Modality `
            -CliContextBucket $ContextBucket `
            -CliLanguageType $LanguageType `
            -CliView $View `
            -CliAaMaxPages $AaMaxPages `
            -CliTimeoutSeconds $TimeoutSeconds

        $aaRes = Fetch-ArtificialAnalysisModels -ApiKey $config.AaApiKey -MaxPages $config.AaMaxPages -TimeoutSeconds $config.TimeoutSeconds
        $orCatRes = Fetch-OpenRouterCatalog -ApiKey $config.OpenRouterApiKey -TimeoutSeconds $config.TimeoutSeconds
        $orRankRes = Fetch-OpenRouterRankings -Config $config

        $sources = @{
            artificialAnalysis = $aaRes
            openrouterCatalog  = $orCatRes
            openrouterRankings = $orRankRes
        }

        $trends = Convert-OpenRouterTrends -Rows $orRankRes.rows
        $merged = Merge-ModelDatasets -AaModels $aaRes.models -OrModels $orCatRes.models -OrTrends $trends
        $ranked = Invoke-ModelRanking -Models $merged -Sort $config.Sort -Limit $config.Limit
        $payload = Build-ShibaPlanPayload -Config $config -Sources $sources -Trends $trends -Ranked $ranked

        $payload | ConvertTo-Json -Depth 16 -Compress | Write-Output
        exit 0
    }
    catch {
        $errMsg = if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message }
        $errPayload = @{
            schema = 'shibaplan-info/v1'
            status = 'error'
            badge  = '获取失败'
            view   = 'metrics'
            items  = @(
                @{
                    label = 'AI 模型排行榜'
                    value = '获取失败'
                    trend = $errMsg
                    tone  = 'error'
                }
            )
        }
        $errPayload | ConvertTo-Json -Depth 6 -Compress | Write-Output
        exit 0
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    Invoke-Main
}
