# Temporizador flutuante - avisa quando o projeto do LightBurn termina
# Uso: clique no atalho "Temporizador.vbs" (ou rode este arquivo no PowerShell)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName Microsoft.VisualBasic
[System.Windows.Forms.Application]::EnableVisualStyles()

# ---------------- configuracao salva ----------------
$cfgDir  = Join-Path $env:APPDATA 'TemporizadorFlutuante'
$cfgFile = Join-Path $cfgDir 'config.json'
$script:cfg = [ordered]@{ X = -1; Y = -1; Segundos = 1800; Som = $true; Opacidade = 100; NoTopo = $true }

if (Test-Path $cfgFile) {
    try {
        $j = Get-Content $cfgFile -Raw | ConvertFrom-Json
        foreach ($k in @('X','Y','Segundos','Som','Opacidade','NoTopo')) {
            if ($null -ne $j.$k) { $script:cfg[$k] = $j.$k }
        }
    } catch { }
}

function Save-Configuracao {
    try {
        if (-not (Test-Path $cfgDir)) { New-Item -ItemType Directory -Path $cfgDir -Force | Out-Null }
        [pscustomobject]$script:cfg | ConvertTo-Json | Out-File -FilePath $cfgFile -Encoding utf8
    } catch { }
}

# ---------------- cores e estado ----------------
$colBg     = [System.Drawing.Color]::FromArgb(24,24,27)
$colBtn    = [System.Drawing.Color]::FromArgb(45,45,52)
$colBtnHov = [System.Drawing.Color]::FromArgb(70,70,80)
$colFg     = [System.Drawing.Color]::FromArgb(240,240,245)
$colAccent = [System.Drawing.Color]::FromArgb(56,189,248)
$colRed    = [System.Drawing.Color]::FromArgb(239,68,68)
$colBgRed  = [System.Drawing.Color]::FromArgb(120,20,20)

$script:total = [int]$script:cfg.Segundos
if ($script:total -lt 60) { $script:total = 1800 }
$script:remaining = $script:total
$script:state     = 'parado'     # parado | rodando | pausado | esgotado
$script:endTime   = Get-Date
$script:finish    = Get-Date
$script:blink     = 0
$script:dragging  = $false
$script:dragCur   = [System.Drawing.Point]::Empty
$script:dragLoc   = [System.Drawing.Point]::Empty

$script:wav = $null
foreach ($f in @('Alarm01.wav','Ring01.wav','Alarm02.wav','notify.wav')) {
    $p = Join-Path $env:WINDIR "Media\$f"
    if (Test-Path $p) { $script:wav = $p; break }
}
$script:player = New-Object System.Media.SoundPlayer

function Format-Tempo([double]$s) {
    $s = [math]::Max(0, [math]::Ceiling($s))
    $h = [int][math]::Floor($s / 3600)
    $m = [int](([math]::Floor($s / 60)) % 60)
    $g = [int]($s % 60)
    if ($h -gt 0) { return ('{0}:{1:00}:{2:00}' -f $h, $m, $g) }
    return ('{0:00}:{1:00}' -f $m, $g)
}

# ---------------- janela ----------------
$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = 'None'
$form.ClientSize      = New-Object System.Drawing.Size(268,118)
$form.BackColor       = $colBg
$form.ShowInTaskbar   = $false
$form.StartPosition   = 'Manual'
$form.TopMost         = [bool]$script:cfg.NoTopo
$form.Opacity         = ([double]$script:cfg.Opacidade) / 100
$form.KeyPreview      = $true
$form.Text            = 'Temporizador'

# cantos arredondados
$gp = New-Object System.Drawing.Drawing2D.GraphicsPath
$rr = 16
$fw = $form.ClientSize.Width
$fh = $form.ClientSize.Height
$gp.AddArc(0, 0, $rr, $rr, 180, 90)
$gp.AddArc($fw - $rr, 0, $rr, $rr, 270, 90)
$gp.AddArc($fw - $rr, $fh - $rr, $rr, $rr, 0, 90)
$gp.AddArc(0, $fh - $rr, $rr, $rr, 90, 90)
$gp.CloseAllFigures()
$form.Region = New-Object System.Drawing.Region($gp)

# posicao inicial (canto inferior direito na primeira vez)
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
if ([int]$script:cfg.X -eq -1) {
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $form.Location = New-Object System.Drawing.Point(($wa.Right - $fw - 20), ($wa.Bottom - $fh - 20))
} else {
    $px = [math]::Min([math]::Max([int]$script:cfg.X, $vs.Left), $vs.Right - $fw)
    $py = [math]::Min([math]::Max([int]$script:cfg.Y, $vs.Top), $vs.Bottom - $fh)
    $form.Location = New-Object System.Drawing.Point($px, $py)
}

# visor
$lbl = New-Object System.Windows.Forms.Label
$lbl.AutoSize  = $false
$lbl.Location  = New-Object System.Drawing.Point(0,6)
$lbl.Size      = New-Object System.Drawing.Size(268,58)
$lbl.TextAlign = 'MiddleCenter'
$lbl.ForeColor = $colFg
$lbl.Font      = New-Object System.Drawing.Font('Consolas', 34, [System.Drawing.FontStyle]::Bold)
$lbl.Text      = (Format-Tempo $script:total)
$form.Controls.Add($lbl)

function New-Botao([string]$txt, [int]$x, [int]$y, [int]$lw, [int]$lh, [int]$fs) {
    $b = New-Object System.Windows.Forms.Button
    $b.Text      = $txt
    $b.Location  = New-Object System.Drawing.Point($x,$y)
    $b.Size      = New-Object System.Drawing.Size($lw,$lh)
    $b.FlatStyle = 'Flat'
    $b.BackColor = $colBtn
    $b.ForeColor = $colFg
    $b.Font      = New-Object System.Drawing.Font('Segoe UI', $fs, [System.Drawing.FontStyle]::Bold)
    $b.Cursor    = [System.Windows.Forms.Cursors]::Hand
    $b.TabStop   = $false
    $b.FlatAppearance.BorderSize = 0
    $b.Add_MouseEnter({ $this.BackColor = $colBtnHov })
    $b.Add_MouseLeave({ $this.BackColor = $colBtn })
    $form.Controls.Add($b)
    $b.BringToFront()
    return $b
}

$btnMenos = New-Botao '-' 6 24 26 26 11
$btnMais  = New-Botao '+' 236 24 26 26 11
$btnStart = New-Botao 'INICIAR' 10 72 100 30 9
$btnZerar = New-Botao 'ZERAR' 116 72 56 30 9
$btnConf  = New-Botao ([string][char]0x2699) 178 72 32 30 10
$btnFecha = New-Botao 'X' 216 72 42 30 9
$btnConf.Font = New-Object System.Drawing.Font('Segoe UI Symbol', 11, [System.Drawing.FontStyle]::Regular)

# barra de progresso
$barra = New-Object System.Windows.Forms.Panel
$barra.Location  = New-Object System.Drawing.Point(0,110)
$barra.Size      = New-Object System.Drawing.Size(268,4)
$barra.BackColor = $colAccent
$form.Controls.Add($barra)

# ---------------- logica ----------------
function Update-Visor {
    if ($script:state -eq 'esgotado') { return }
    $rem = $script:remaining
    if ($script:state -eq 'rodando') { $rem = ($script:endTime - (Get-Date)).TotalSeconds }
    $lbl.Text = (Format-Tempo $rem)
    $frac = 0
    if ($script:total -gt 0) { $frac = [math]::Max(0, [math]::Min(1, $rem / $script:total)) }
    $barra.Width = [int](268 * $frac)
}

function Start-Alarme {
    $script:state  = 'esgotado'
    $script:finish = Get-Date
    $script:blink  = 0
    $lbl.ForeColor   = $colRed
    $barra.BackColor = $colRed
    $barra.Width     = 268
    $btnStart.Text   = 'OK'
    $form.TopMost = $true
    try { $form.Activate() } catch { }
    if ($script:cfg.Som -and $script:wav) {
        try { $script:player.SoundLocation = $script:wav; $script:player.PlayLooping() } catch { }
    }
}

function Stop-Alarme {
    try { $script:player.Stop() } catch { }
    $form.BackColor  = $colBg
    $lbl.ForeColor   = $colFg
    $barra.BackColor = $colAccent
    $form.TopMost    = [bool]$script:cfg.NoTopo
}

function Update-MarcaOpacidade {
    foreach ($it in $script:opacItems) {
        $it.Checked = ([int]$it.Tag -eq [int]$script:cfg.Opacidade)
    }
}

function Set-Ajuste([int]$delta) {
    $novo = $script:total + $delta
    if ($novo -lt 60) { $novo = 60 }
    if ($novo -gt 86340) { $novo = 86340 }
    $delta = $novo - $script:total
    $script:total = $novo
    if ($script:state -eq 'rodando') {
        $script:endTime = $script:endTime.AddSeconds($delta)
    } elseif ($script:state -eq 'esgotado') {
        Stop-Alarme
        $script:state = 'parado'
        $script:remaining = $script:total
        $btnStart.Text = 'INICIAR'
    } else {
        $script:remaining = $script:total
    }
    Update-Visor
}

$tmr = New-Object System.Windows.Forms.Timer
$tmr.Interval = 200
$tmr.Add_Tick({
    if ($script:state -eq 'rodando') {
        if ((($script:endTime - (Get-Date)).TotalSeconds) -le 0) {
            Start-Alarme
        } else {
            Update-Visor
        }
    } elseif ($script:state -eq 'esgotado') {
        $passou = ((Get-Date) - $script:finish).TotalSeconds
        $lbl.Text = '+' + (Format-Tempo $passou)
        $script:blink++
        if (($script:blink % 3) -eq 0) {
            if ($form.BackColor -eq $colBg) { $form.BackColor = $colBgRed } else { $form.BackColor = $colBg }
        }
    }
})
$tmr.Start()

$btnStart.Add_Click({
    switch ($script:state) {
        'parado' {
            if ($script:remaining -le 0) { $script:remaining = $script:total }
            $script:endTime = (Get-Date).AddSeconds($script:remaining)
            $script:state = 'rodando'
            $btnStart.Text = 'PAUSAR'
        }
        'rodando' {
            $script:remaining = ($script:endTime - (Get-Date)).TotalSeconds
            $script:state = 'pausado'
            $btnStart.Text = 'CONTINUAR'
        }
        'pausado' {
            $script:endTime = (Get-Date).AddSeconds($script:remaining)
            $script:state = 'rodando'
            $btnStart.Text = 'PAUSAR'
        }
        'esgotado' {
            Stop-Alarme
            $script:state = 'parado'
            $script:remaining = $script:total
            $btnStart.Text = 'INICIAR'
            Update-Visor
        }
    }
})

$btnZerar.Add_Click({
    Stop-Alarme
    $script:state = 'parado'
    $script:remaining = $script:total
    $btnStart.Text = 'INICIAR'
    Update-Visor
})

$btnMenos.Add_Click({
    $passo = 60
    if ([System.Windows.Forms.Control]::ModifierKeys -band [System.Windows.Forms.Keys]::Shift) { $passo = 15 }
    Set-Ajuste (-1 * $passo)
})
$btnMais.Add_Click({
    $passo = 60
    if ([System.Windows.Forms.Control]::ModifierKeys -band [System.Windows.Forms.Keys]::Shift) { $passo = 15 }
    Set-Ajuste $passo
})
$btnFecha.Add_Click({ $form.Close() })

# roda do mouse sobre a janela ajusta o tempo
$onWheel = {
    $e = $args[1]
    $passo = 60
    if ([System.Windows.Forms.Control]::ModifierKeys -band [System.Windows.Forms.Keys]::Shift) { $passo = 15 }
    if ($e.Delta -gt 0) { Set-Ajuste $passo } else { Set-Ajuste (-1 * $passo) }
}
$lbl.Add_MouseWheel($onWheel)
$form.Add_MouseWheel($onWheel)

# duplo clique no visor digita os minutos
$lbl.Add_DoubleClick({
    $atual = [string][int][math]::Round($script:total / 60)
    $resp = [Microsoft.VisualBasic.Interaction]::InputBox('Duracao em minutos:', 'Temporizador', $atual)
    if ($resp -match '^\s*\d+([.,]\d+)?\s*$') {
        $min = [double]($resp -replace ',', '.')
        $seg = [int][math]::Round($min * 60)
        if ($seg -lt 60) { $seg = 60 }
        Set-Ajuste ($seg - $script:total)
    }
})

# arrastar a janela com o mouse
$onDown = {
    $e = $args[1]
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        $script:dragging = $true
        $script:dragCur = [System.Windows.Forms.Cursor]::Position
        $script:dragLoc = $form.Location
    }
}
$onMove = {
    if ($script:dragging) {
        $pt = [System.Windows.Forms.Cursor]::Position
        $form.Location = New-Object System.Drawing.Point(
            ($script:dragLoc.X + $pt.X - $script:dragCur.X),
            ($script:dragLoc.Y + $pt.Y - $script:dragCur.Y))
    }
}
$onUp = { $script:dragging = $false }
foreach ($c in @($form, $lbl, $barra)) {
    $c.Add_MouseDown($onDown)
    $c.Add_MouseMove($onMove)
    $c.Add_MouseUp($onUp)
}

# atalhos de teclado
$form.Add_KeyDown({
    $e = $args[1]
    if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Space) {
        $btnStart.PerformClick()
        $e.Handled = $true
    } elseif ($e.KeyCode -eq [System.Windows.Forms.Keys]::R) {
        $btnZerar.PerformClick()
    } elseif ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) {
        if ($script:state -eq 'esgotado') { $btnStart.PerformClick() }
    }
})

# menu de configuracao (botao da engrenagem e botao direito do mouse)
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$menu.ShowImageMargin = $false
$menu.ShowCheckMargin = $true

$miTitulo = $menu.Items.Add('Opacidade (transparencia)')
$miTitulo.Enabled = $false

$script:opacItems = @()
foreach ($o in @(100,90,80,70,60,50,40)) {
    $it = $menu.Items.Add("$o %")
    $it.Tag = $o
    $it.Add_Click({
        $v = [int]$this.Tag
        $script:cfg.Opacidade = $v
        $form.Opacity = $v / 100
        Update-MarcaOpacidade
    })
    $script:opacItems += $it
}

$menu.Items.Add('-') | Out-Null

$miTopo = $menu.Items.Add('Sempre no topo')
$miTopo.CheckOnClick = $true
$miTopo.Checked = [bool]$script:cfg.NoTopo
$miTopo.Add_Click({ $script:cfg.NoTopo = $this.Checked; $form.TopMost = [bool]$this.Checked })

$miSom = $menu.Items.Add('Som do alarme')
$miSom.CheckOnClick = $true
$miSom.Checked = [bool]$script:cfg.Som
$miSom.Add_Click({
    $script:cfg.Som = $this.Checked
    if (-not $this.Checked) { try { $script:player.Stop() } catch { } }
})

$menu.Items.Add('-') | Out-Null
$miSair = $menu.Items.Add('Fechar')
$miSair.Add_Click({ $form.Close() })

Update-MarcaOpacidade

$btnConf.Add_Click({ $menu.Show($btnConf, 0, $btnConf.Height) })
$form.ContextMenuStrip = $menu
$lbl.ContextMenuStrip  = $menu

$form.Add_FormClosing({
    try { $script:player.Stop() } catch { }
    $tmr.Stop()
    $script:cfg.X = $form.Location.X
    $script:cfg.Y = $form.Location.Y
    $script:cfg.Segundos = [int]$script:total
    Save-Configuracao
})

Update-Visor
$form.Add_Shown({ $form.Activate() })
[void]$form.ShowDialog()
$form.Dispose()
