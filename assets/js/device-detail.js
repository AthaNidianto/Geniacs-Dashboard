// Helper anti-XSS. Didefinisikan juga di sini supaya halaman tetap jalan walau main.js versi lama
// masih ter-cache di browser (main.js memuat versi yang sama).
if (typeof window.escapeHtml !== 'function') {
    window.escapeHtml = function (v) {
        return String(v === null || v === undefined ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
}
if (typeof window.escapeAttrJson !== 'function') {
    window.escapeAttrJson = function (obj) { return window.escapeHtml(JSON.stringify(obj)); };
}

// Device ID is set via global variable in device-detail.php
const deviceId = window.DEVICE_ID || '';
let savedScrollPosition = 0;

// Helper function to get active tab name
function getActiveTabName() {
    const activeTab = document.querySelector('.nav-link.active');
    if (!activeTab) return 'Unknown';

    const tabText = activeTab.textContent.trim();
    return tabText.replace(/\(\d+\)/g, '').trim(); // Remove badge counts like (2)
}

async function loadDeviceDetail(isAutoRefresh = false) {
    // Save current scroll position if this is an auto-refresh
    if (isAutoRefresh) {
        savedScrollPosition = window.pageYOffset || document.documentElement.scrollTop;
        const activeTab = getActiveTabName();
        console.debug(`[AUTO-REFRESH] Saving scroll position: ${savedScrollPosition}px (Active tab: ${activeTab})`);
    } else {
        // Manual refresh - reset scroll to top
        savedScrollPosition = 0;
    }

    // For auto-refresh: NO loading spinner at all (silent refresh)
    // For manual refresh: Show full loading spinner
    if (!isAutoRefresh) {
        // Full loading for manual refresh only
        document.getElementById('loading-spinner').innerHTML = '<div class="spinner"></div>';
        document.getElementById('loading-spinner').style.display = 'block';
        document.getElementById('deviceTabs').style.display = 'none';
        document.getElementById('deviceTabContent').style.display = 'none';
    }

    const result = await fetchAPI('/api/get-device-detail.php?device_id=' + encodeURIComponent(deviceId));

    if (result && result.success) {
        const device = result.device;

        // Update badge
        document.getElementById('device-id-badge').textContent = device.serial_number;

        // Tombol Ping disembunyikan untuk MikroTik
        if (typeof initPingDiag === 'function') initPingDiag(device);

        // Update tags badge
        updateTagsBadge(device.tags || []);

        // Update badge counts
        document.getElementById('wan-count-badge').textContent = device.wan_details ? device.wan_details.length : 0;
        document.getElementById('devices-count-badge').textContent = device.connected_devices ? device.connected_devices.length : 0;

        // Populate Overview Tab
        document.getElementById('overview-content').innerHTML = `
            <div class="row">
                <div class="col-md-6">
                    <h6><i class="bi bi-info-circle"></i> Basic Information</h6>
                    <table class="table table-sm table-bordered">
                        <tr><th width="40%">Device ID</th><td>${escapeHtml(device.device_id)}</td></tr>
                        <tr><th>Serial Number</th><td>${escapeHtml(device.serial_number)}</td></tr>
                        <tr><th>MAC Address</th><td>${escapeHtml(device.mac_address)}</td></tr>
                        <tr><th>Last Inform</th><td>${escapeHtml(device.last_inform)}</td></tr>
                        <tr><th>Status</th><td><span class="badge ${device.status === 'online' ? 'online' : 'offline'}">${escapeHtml(device.status)}</span></td></tr>
                        <tr><th>Manufacturer</th><td>${escapeHtml(device.manufacturer)}</td></tr>
                        <tr><th>Product Class</th><td>${escapeHtml(device.product_class)}</td></tr>
                        <tr><th>OUI</th><td>${escapeHtml(device.oui)}</td></tr>
                    </table>
                </div>
                <div class="col-md-6">
                    <h6><i class="bi bi-cpu"></i> Hardware/Software</h6>
                    <table class="table table-sm table-bordered">
                        <tr><th width="40%">Hardware Version</th><td>${escapeHtml(device.hardware_version)}</td></tr>
                        <tr><th>Software Version</th><td>${escapeHtml(device.software_version)}</td></tr>
                        <tr><th>Uptime</th><td>${formatUptime(device.uptime)}</td></tr>
                    </table>

                    <h6 class="mt-4"><i class="bi bi-broadcast"></i> Optical Information</h6>
                    <table class="table table-sm table-bordered">
                        <tr><th width="40%">Rx Power</th><td>${escapeHtml(device.rx_power)} dBm</td></tr>
                        <tr><th>Temperature</th><td>${escapeHtml(device.temperature)}°C</td></tr>
                    </table>
                </div>
            </div>
            <div class="row mt-3">
                <div class="col-md-12">
                    <h6><i class="bi bi-ethernet"></i> Network Information</h6>
                    <table class="table table-sm table-bordered">
                        <tr>
                            <th width="20%">IP TR069</th>
                            <td>${makeIPClickable(extractIP(device.ip_tr069))}</td>
                        </tr>
                        ${renderWifiRows(device)}
                        <tr>
                            <th>Full TR069 URL</th>
                            <td><small>${escapeHtml(device.ip_tr069)}</small></td>
                        </tr>
                    </table>

                    <h6 class="mt-4">
                        <i class="bi bi-shield-lock"></i> Admin Web Access
                        ${(device.admin_user === 'N/A' || !device.admin_user || device.admin_user === '' || device.admin_user === null || device.admin_user === undefined) ?
                            '<button id="get-credentials-btn" class="btn btn-sm btn-warning ms-2" onclick="summonForAdminCredentials()" title="Summon device to get admin credentials"><i class="bi bi-lightning-charge"></i> Get Credentials</button>' :
                            ''}
                    </h6>
                    <div id="credentials-status" class="alert alert-info" style="display:none;">
                        <i class="bi bi-info-circle"></i> <span id="credentials-status-text"></span>
                    </div>
                    <table class="table table-sm table-bordered">
                        <tr>
                            <th width="20%">Super Admin User</th>
                            <td>
                                <code>${escapeHtml(device.admin_user || 'N/A')}</code>
                            </td>
                        </tr>
                        <tr>
                            <th>Super Admin Password</th>
                            <td>
                                <span id="admin-pass-hidden">********</span>
                                <span id="admin-pass-shown" style="display:none;"><code>${escapeHtml(device.admin_password || 'N/A')}</code></span>
                                <button class="btn btn-sm btn-link" onclick="toggleAdminPassword()">
                                    <i id="admin-toggle-icon" class="bi bi-eye"></i>
                                </button>
                            </td>
                        </tr>
                        <tr>
                            <th>Telecom Password</th>
                            <td>
                                <span id="telecom-pass-hidden">********</span>
                                <span id="telecom-pass-shown" style="display:none;"><code>${escapeHtml(device.telecom_password || 'N/A')}</code></span>
                                <button class="btn btn-sm btn-link" onclick="toggleTelecomPassword()">
                                    <i id="telecom-toggle-icon" class="bi bi-eye"></i>
                                </button>
                            </td>
                        </tr>
                    </table>
                    ${(device.admin_user === 'N/A' || !device.admin_user || device.admin_user === '' || device.admin_user === null || device.admin_user === undefined) ?
                        '<div class="alert alert-info mt-2"><i class="bi bi-info-circle"></i> <strong>Admin credentials belum tersedia.</strong><br><br>Klik tombol <strong>"Get Credentials"</strong> untuk mengambil username dan password dari device.<br><br>⏱️ <em>Proses membutuhkan waktu ~20 detik (otomatis summon 2x untuk device baru)</em></div>' :
                        ''}
                </div>
            </div>
        `;

        // Populate LAN Ports Tab
        currentLanDevice = device;
        const lanEl = document.getElementById('lan-content');
        if (lanEl) {
            lanEl.innerHTML = renderLanPortsTab(device.lan_ports || []);
        }
        const lanBadge = document.getElementById('lan-count-badge');
        if (lanBadge) {
            lanBadge.textContent = (device.lan_ports || []).length;
        }

        // Populate WAN Connections Tab
        document.getElementById('wan-content').innerHTML = renderWANDetailsTab(device.wan_details);

        // Populate DHCP Server Tab
        document.getElementById('dhcp-content').innerHTML = renderDHCPServerTab(device.dhcp_server);

        // Populate Connected Devices Tab
        document.getElementById('devices-content').innerHTML = renderConnectedDevicesTab(device.connected_devices);

        // Hide loading, show tabs (only if they were hidden)
        document.getElementById('loading-spinner').style.display = 'none';
        if (!isAutoRefresh) {
            document.getElementById('deviceTabs').style.display = 'flex';
            document.getElementById('deviceTabContent').style.display = 'block';
        }

        // Restore scroll position after refresh (if saved)
        if (isAutoRefresh && savedScrollPosition > 0) {
            setTimeout(() => {
                window.scrollTo(0, savedScrollPosition);
                const activeTab = getActiveTabName();
                console.debug(`[AUTO-REFRESH] ✓ Restored scroll position: ${savedScrollPosition}px (Active tab: ${activeTab})`);
            }, 50);
        }

        // Restore scroll position after Get Credentials (from sessionStorage)
        const credentialsScrollPos = sessionStorage.getItem('credentialsScrollPosition');
        if (credentialsScrollPos) {
            setTimeout(() => {
                window.scrollTo(0, parseInt(credentialsScrollPos));
                console.log('[GET-CREDENTIALS] ✓ Restored scroll position:', credentialsScrollPos);
                // Clear sessionStorage after use
                sessionStorage.removeItem('credentialsScrollPosition');
            }, 50);
        }

    } else {
        // Show error in loading area
        document.getElementById('loading-spinner').innerHTML = '<div class="alert alert-danger">Failed to load device details</div>';
    }
}

function extractIP(ipString) {
    if (!ipString || ipString === 'N/A') return 'N/A';
    const match = ipString.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/);
    return match ? match[1] : 'N/A';
}

function makeIPClickable(ip) {
    if (!ip || ip === 'N/A' || ip === '0.0.0.0') {
        return escapeHtml(ip);
    }

    // Check if it's a valid IP address
    const ipRegex = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (!ipRegex.test(ip)) {
        return escapeHtml(ip);
    }

    return `<a href="http://${ip}" target="_blank" rel="noopener noreferrer" title="Open http://${ip}">${ip}</a>`;
}

function renderWANDetailsTab(wanDetails) {
    if (!wanDetails || wanDetails.length === 0) {
        return `
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h6><i class="bi bi-globe"></i> WAN Connection Details</h6>
                <button class="btn btn-sm btn-success" onclick="openAddWANModal()"><i class="bi bi-plus-lg"></i> Add WAN Connection</button>
            </div>
            <div class="alert alert-info">
                <i class="bi bi-info-circle"></i> No WAN connections configured on this device.
                <button class="btn btn-sm btn-success ms-2" onclick="openAddWANModal()">
                    <i class="bi bi-plus-lg"></i> Add First Connection
                </button>
            </div>
        `;
    }

    let html = '<div class="d-flex justify-content-between align-items-center mb-3">';
    html += '<h6><i class="bi bi-globe"></i> WAN Connection Details</h6>';
    html += '<button class="btn btn-sm btn-success" onclick="openAddWANModal()"><i class="bi bi-plus-lg"></i> Add WAN Connection</button>';
    html += '</div>';

    wanDetails.forEach((wan, index) => {
        const statusBadge = wan.status === 'Connected' ?
            '<span class="badge online">Connected</span>' :
            '<span class="badge offline">Disconnected</span>';

        // Check if this is a bridge connection
        const isBridge = wan.connection_type && (
            wan.connection_type.includes('Bridge') ||
            wan.connection_type.includes('Bridged')
        );

        // Extract VLAN ID from connection name
        const vlanMatch = (wan.name || '').match(/VID[_-]?(\d+)/i);
        const vlanId = (wan.vlan_id && wan.vlan_id !== 'N/A') ? wan.vlan_id : (vlanMatch ? vlanMatch[1] : null);

        // Check if this is TR069 connection
        const isTR069 = (wan.service_list && (wan.service_list.toUpperCase().includes('TR069') || wan.service_list.toUpperCase().includes('CWMP'))) ||
                        (wan.name && (wan.name.toUpperCase().includes('TR069') || wan.name.toUpperCase().includes('CWMP')));

        html += `
            <div class="card mb-3">
                <div class="card-header bg-light">
                    <div class="d-flex justify-content-between align-items-center">
                        <div>
                            <strong>${escapeHtml(wan.name)}</strong>
                            <span class="badge bg-info ms-2">${escapeHtml(wan.type)}</span>
                            ${statusBadge}
                            ${isBridge ? '<span class="badge bg-secondary ms-2">Bridge Mode</span>' : ''}
                            ${isTR069 ? '<span class="badge bg-danger ms-2"><i class="bi bi-exclamation-triangle"></i> TR069</span>' : ''}
                        </div>
                        <div>
                            <button class="btn btn-sm btn-warning" onclick='openEditWANModal(${escapeAttrJson(wan)})'>
                                <i class="bi bi-pencil"></i> Edit
                            </button>
                            <button class="btn btn-sm btn-danger" onclick='openDeleteWANModal(${escapeAttrJson(wan)})'>
                                <i class="bi bi-trash"></i> Delete
                            </button>
                        </div>
                    </div>
                </div>
                <div class="card-body">`;

        // Build table content (same as before)
        if (isBridge) {
            html += `
                    <table class="table table-sm table-bordered mb-0">
                        <tr>
                            <th width="30%">Connection Type</th>
                            <td>${escapeHtml(wan.connection_type)}</td>
                        </tr>`;

            if (vlanId) {
                html += `
                        <tr>
                            <th>VLAN ID</th>
                            <td>${escapeHtml(vlanId)}</td>
                        </tr>`;
            }

            if (wan.binding && wan.binding !== 'N/A') {
                html += `
                        <tr>
                            <th>Bound to</th>
                            <td><span class="badge bg-primary">${escapeHtml(wan.binding)}</span></td>
                        </tr>`;
            }

            html += `
                    </table>`;
        } else {
            html += `
                    <table class="table table-sm table-bordered mb-0">
                        <tr>
                            <th width="30%">Connection Type</th>
                            <td>${escapeHtml(wan.connection_type)}</td>
                        </tr>`;

            if (vlanId) {
                html += `
                        <tr>
                            <th>VLAN ID</th>
                            <td>${escapeHtml(vlanId)}</td>
                        </tr>`;
            }

            if (wan.binding && wan.binding !== 'N/A') {
                html += `
                        <tr>
                            <th>Bound to</th>
                            <td><span class="badge bg-primary">${escapeHtml(wan.binding)}</span></td>
                        </tr>`;
            }

            if (wan.external_ip && wan.external_ip !== 'N/A' && wan.external_ip !== '0.0.0.0') {
                html += `
                        <tr>
                            <th>External IP</th>
                            <td>${makeIPClickable(wan.external_ip)}</td>
                        </tr>`;
            }

            if (wan.gateway && wan.gateway !== 'N/A' && wan.gateway !== '0.0.0.0') {
                html += `
                        <tr>
                            <th>Gateway</th>
                            <td>${makeIPClickable(wan.gateway)}</td>
                        </tr>`;
            }

            if (wan.subnet_mask && wan.subnet_mask !== 'N/A') {
                html += `
                        <tr>
                            <th>Subnet Mask</th>
                            <td>${escapeHtml(wan.subnet_mask)}</td>
                        </tr>`;
            }

            if (wan.dns_servers && wan.dns_servers !== 'N/A' && wan.dns_servers !== '') {
                html += `
                        <tr>
                            <th>DNS Servers</th>
                            <td>${escapeHtml(wan.dns_servers)}</td>
                        </tr>`;
            }

            if (wan.mac_address && wan.mac_address !== 'N/A' && wan.mac_address !== '00:00:00:00:00:00') {
                html += `
                        <tr>
                            <th>MAC Address</th>
                            <td>${escapeHtml(wan.mac_address)}</td>
                        </tr>`;
            }

            if (wan.type === 'PPPoE') {
                if (wan.username && wan.username !== 'N/A' && wan.username !== '') {
                    html += `
                        <tr>
                            <th>Username</th>
                            <td>${escapeHtml(wan.username)}</td>
                        </tr>`;
                }

                if (wan.last_error && wan.last_error !== 'N/A') {
                    html += `
                        <tr>
                            <th>Last Error</th>
                            <td>${escapeHtml(wan.last_error)}</td>
                        </tr>`;
                }

                if (wan.mru_size && wan.mru_size !== 'N/A' && wan.mru_size !== '0' && wan.mru_size !== 0) {
                    html += `
                        <tr>
                            <th>MRU Size</th>
                            <td>${escapeHtml(wan.mru_size)}</td>
                        </tr>`;
                }
            }

            if (wan.type === 'IP') {
                if (wan.addressing_type && wan.addressing_type !== 'N/A') {
                    html += `
                        <tr>
                            <th>Addressing Type</th>
                            <td>${escapeHtml(wan.addressing_type)}</td>
                        </tr>`;
                }
            }

            if (wan.uptime && wan.uptime !== 'N/A' && wan.uptime !== '0' && wan.uptime !== 0) {
                html += `
                        <tr>
                            <th>Uptime</th>
                            <td>${formatUptime(wan.uptime)}</td>
                        </tr>`;
            }

            html += `
                    </table>`;
        }

        html += `
                </div>
            </div>
        `;
    });

    return html;
}

function renderWANDetails(wanDetails) {
    if (!wanDetails || wanDetails.length === 0) {
        return '';
    }

    let html = '<div class="row mt-3"><div class="col-md-12">';
    html += '<div class="d-flex justify-content-between align-items-center mb-2">';
    html += '<h6><i class="bi bi-globe"></i> WAN Connection Details</h6>';
    html += '<button class="btn btn-sm btn-success" onclick="openAddWANModal()"><i class="bi bi-plus-lg"></i> Add WAN Connection</button>';
    html += '</div>';

    wanDetails.forEach((wan, index) => {
        const statusBadge = wan.status === 'Connected' ?
            '<span class="badge online">Connected</span>' :
            '<span class="badge offline">Disconnected</span>';

        // Check if this is a bridge connection
        const isBridge = wan.connection_type && (
            wan.connection_type.includes('Bridge') ||
            wan.connection_type.includes('Bridged')
        );

        // Extract VLAN ID from connection name (e.g., "2_INTERNET_B_VID_20" -> "20")
        const vlanMatch = (wan.name || '').match(/VID[_-]?(\d+)/i);
        const vlanId = (wan.vlan_id && wan.vlan_id !== 'N/A') ? wan.vlan_id : (vlanMatch ? vlanMatch[1] : null);

        // Check if this is TR069 connection
        const isTR069 = (wan.service_list && (wan.service_list.toUpperCase().includes('TR069') || wan.service_list.toUpperCase().includes('CWMP'))) ||
                        (wan.name && (wan.name.toUpperCase().includes('TR069') || wan.name.toUpperCase().includes('CWMP')));

        html += `
            <div class="card mb-3">
                <div class="card-header bg-light">
                    <div class="d-flex justify-content-between align-items-center">
                        <div>
                            <strong>${escapeHtml(wan.name)}</strong>
                            <span class="badge bg-info ms-2">${escapeHtml(wan.type)}</span>
                            ${statusBadge}
                            ${isBridge ? '<span class="badge bg-secondary ms-2">Bridge Mode</span>' : ''}
                            ${isTR069 ? '<span class="badge bg-danger ms-2"><i class="bi bi-exclamation-triangle"></i> TR069</span>' : ''}
                        </div>
                        <div>
                            <button class="btn btn-sm btn-warning" onclick='openEditWANModal(${escapeAttrJson(wan)})'>
                                <i class="bi bi-pencil"></i> Edit
                            </button>
                            <button class="btn btn-sm btn-danger" onclick='openDeleteWANModal(${escapeAttrJson(wan)})'>
                                <i class="bi bi-trash"></i> Delete
                            </button>
                        </div>
                    </div>
                </div>
                <div class="card-body">`;

        // For bridge connections, show minimal info
        if (isBridge) {
            html += `
                    <table class="table table-sm table-bordered mb-0">
                        <tr>
                            <th width="30%">Connection Type</th>
                            <td>${escapeHtml(wan.connection_type)}</td>
                        </tr>`;

            if (vlanId) {
                html += `
                        <tr>
                            <th>VLAN ID</th>
                            <td>${escapeHtml(vlanId)}</td>
                        </tr>`;
            }

            if (wan.binding && wan.binding !== 'N/A') {
                html += `
                        <tr>
                            <th>Bound to</th>
                            <td><span class="badge bg-primary">${escapeHtml(wan.binding)}</span></td>
                        </tr>`;
            }

            html += `
                    </table>`;
        } else {
            // For routed connections, show all available info
            html += `
                    <table class="table table-sm table-bordered mb-0">
                        <tr>
                            <th width="30%">Connection Type</th>
                            <td>${escapeHtml(wan.connection_type)}</td>
                        </tr>`;

            if (vlanId) {
                html += `
                        <tr>
                            <th>VLAN ID</th>
                            <td>${escapeHtml(vlanId)}</td>
                        </tr>`;
            }

            if (wan.binding && wan.binding !== 'N/A') {
                html += `
                        <tr>
                            <th>Bound to</th>
                            <td><span class="badge bg-primary">${escapeHtml(wan.binding)}</span></td>
                        </tr>`;
            }

            // Show External IP if available
            if (wan.external_ip && wan.external_ip !== 'N/A' && wan.external_ip !== '0.0.0.0') {
                html += `
                        <tr>
                            <th>External IP</th>
                            <td>${makeIPClickable(wan.external_ip)}</td>
                        </tr>`;
            }

            // Show Gateway if available
            if (wan.gateway && wan.gateway !== 'N/A' && wan.gateway !== '0.0.0.0') {
                html += `
                        <tr>
                            <th>Gateway</th>
                            <td>${makeIPClickable(wan.gateway)}</td>
                        </tr>`;
            }

            // Show Subnet Mask if available
            if (wan.subnet_mask && wan.subnet_mask !== 'N/A') {
                html += `
                        <tr>
                            <th>Subnet Mask</th>
                            <td>${escapeHtml(wan.subnet_mask)}</td>
                        </tr>`;
            }

            // Show DNS Servers if available
            if (wan.dns_servers && wan.dns_servers !== 'N/A' && wan.dns_servers !== '') {
                html += `
                        <tr>
                            <th>DNS Servers</th>
                            <td>${escapeHtml(wan.dns_servers)}</td>
                        </tr>`;
            }

            // Show MAC Address if available
            if (wan.mac_address && wan.mac_address !== 'N/A' && wan.mac_address !== '00:00:00:00:00:00') {
                html += `
                        <tr>
                            <th>MAC Address</th>
                            <td>${escapeHtml(wan.mac_address)}</td>
                        </tr>`;
            }

            // PPPoE specific fields
            if (wan.type === 'PPPoE') {
                if (wan.username && wan.username !== 'N/A' && wan.username !== '') {
                    html += `
                        <tr>
                            <th>Username</th>
                            <td>${escapeHtml(wan.username)}</td>
                        </tr>`;
                }

                if (wan.last_error && wan.last_error !== 'N/A') {
                    html += `
                        <tr>
                            <th>Last Error</th>
                            <td>${escapeHtml(wan.last_error)}</td>
                        </tr>`;
                }

                if (wan.mru_size && wan.mru_size !== 'N/A' && wan.mru_size !== '0' && wan.mru_size !== 0) {
                    html += `
                        <tr>
                            <th>MRU Size</th>
                            <td>${escapeHtml(wan.mru_size)}</td>
                        </tr>`;
                }
            }

            // IP Connection specific fields
            if (wan.type === 'IP') {
                if (wan.addressing_type && wan.addressing_type !== 'N/A') {
                    html += `
                        <tr>
                            <th>Addressing Type</th>
                            <td>${escapeHtml(wan.addressing_type)}</td>
                        </tr>`;
                }
            }

            // Show uptime if available and not 0
            if (wan.uptime && wan.uptime !== 'N/A' && wan.uptime !== '0' && wan.uptime !== 0) {
                html += `
                        <tr>
                            <th>Uptime</th>
                            <td>${formatUptime(wan.uptime)}</td>
                        </tr>`;
            }

            html += `
                    </table>`;
        }

        html += `
                </div>
            </div>
        `;
    });

    html += '</div></div>';
    return html;
}

function renderDHCPServerTab(dhcpServer) {
    if (!dhcpServer) {
        return '<div class="alert alert-info"><i class="bi bi-info-circle"></i> DHCP server not supported on this device</div>';
    }

    let html = '<div class="d-flex justify-content-between align-items-center mb-3">';
    html += '<h6><i class="bi bi-router"></i> DHCP Server Configuration</h6>';
    html += `<button class="btn btn-sm btn-primary" onclick='openEditDHCPModal(${escapeAttrJson(dhcpServer)})'><i class="bi bi-pencil"></i> Edit DHCP</button>`;
    html += '</div>';

    const dhcpEnabled = dhcpServer.enabled === true || dhcpServer.enabled === 'true';
    const statusBadge = dhcpEnabled ?
        '<span class="badge online">Enabled</span>' :
        '<span class="badge offline">Disabled</span>';

    html += `
        <div class="card">
            <div class="card-header bg-light">
                <strong>DHCP Server Status</strong>
                ${statusBadge}
            </div>
            <div class="card-body">
                <table class="table table-sm table-bordered mb-0">
                    <tr>
                        <th width="30%">DHCP Server</th>
                        <td>${dhcpEnabled ? 'Enabled' : 'Disabled'}</td>
                    </tr>`;

    if (dhcpEnabled || dhcpServer.min_address !== 'N/A') {
        html += `
                    <tr>
                        <th>IP Address Pool Start</th>
                        <td>${escapeHtml(dhcpServer.min_address)}</td>
                    </tr>
                    <tr>
                        <th>IP Address Pool End</th>
                        <td>${escapeHtml(dhcpServer.max_address || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Subnet Mask</th>
                        <td>${escapeHtml(dhcpServer.subnet_mask || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Default Gateway</th>
                        <td>${makeIPClickable(dhcpServer.gateway || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>DNS Servers</th>
                        <td>${escapeHtml(dhcpServer.dns_servers || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Lease Time</th>
                        <td>${dhcpServer.lease_time ? formatUptime(dhcpServer.lease_time) : 'N/A'}</td>
                    </tr>`;
    }

    html += `
                </table>
            </div>
        </div>
    `;

    return html;
}

function renderDHCPServer(dhcpServer) {
    if (!dhcpServer) {
        return '';
    }

    let html = '<div class="row mt-3"><div class="col-md-12">';
    html += '<div class="d-flex justify-content-between align-items-center mb-2">';
    html += '<h6><i class="bi bi-router"></i> DHCP Server Configuration</h6>';
    html += `<button class="btn btn-sm btn-primary" onclick='openEditDHCPModal(${escapeAttrJson(dhcpServer)})'><i class="bi bi-pencil"></i> Edit DHCP</button>`;
    html += '</div>';

    const dhcpEnabled = dhcpServer.enabled === true || dhcpServer.enabled === 'true';
    const statusBadge = dhcpEnabled ?
        '<span class="badge online">Enabled</span>' :
        '<span class="badge offline">Disabled</span>';

    html += `
        <div class="card">
            <div class="card-header bg-light">
                <strong>DHCP Server Status</strong>
                ${statusBadge}
            </div>
            <div class="card-body">
                <table class="table table-sm table-bordered mb-0">
                    <tr>
                        <th width="30%">DHCP Server</th>
                        <td>${dhcpEnabled ? 'Enabled' : 'Disabled'}</td>
                    </tr>`;

    if (dhcpEnabled && dhcpServer.min_address) {
        html += `
                    <tr>
                        <th>IP Address Pool Start</th>
                        <td>${escapeHtml(dhcpServer.min_address)}</td>
                    </tr>
                    <tr>
                        <th>IP Address Pool End</th>
                        <td>${escapeHtml(dhcpServer.max_address || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Subnet Mask</th>
                        <td>${escapeHtml(dhcpServer.subnet_mask || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Default Gateway</th>
                        <td>${makeIPClickable(dhcpServer.gateway || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>DNS Servers</th>
                        <td>${escapeHtml(dhcpServer.dns_servers || 'N/A')}</td>
                    </tr>
                    <tr>
                        <th>Lease Time</th>
                        <td>${dhcpServer.lease_time ? formatUptime(dhcpServer.lease_time) : 'N/A'}</td>
                    </tr>`;
    }

    html += `
                </table>
            </div>
        </div>
    `;

    html += '</div></div>';
    return html;
}

function renderConnectedDevicesTab(connectedDevices) {
    if (!connectedDevices || connectedDevices.length === 0) {
        return `
            <div class="alert alert-info">
                <i class="bi bi-info-circle"></i> No devices currently connected to this ONU
            </div>
        `;
    }

    let html = '<h6><i class="bi bi-hdd-network"></i> Connected Devices <span class="badge bg-primary">' + connectedDevices.length + '</span></h6>';

    html += `
        <div class="table-responsive">
            <table class="table table-sm table-bordered table-hover table-cards" id="connected-devices-table">
                <thead class="table-light">
                    <tr>
                        <th width="4%" class="text-center">#</th>
                        <th width="18%"><i class="bi bi-pc-display"></i> Device Name</th>
                        <th width="12%"><i class="bi bi-hdd-network"></i> IP Address</th>
                        <th width="15%"><i class="bi bi-ethernet"></i> MAC Address</th>
                        <th width="10%" class="text-center"><i class="bi bi-wifi"></i> Connection</th>
                        <th width="10%" class="text-center"><i class="bi bi-check-circle"></i> Status</th>
                    </tr>
                </thead>
                <tbody>
    `;

    connectedDevices.forEach((device, index) => {
        // Determine connection type icon
        let connectionIcon = 'bi-ethernet';
        let connectionBadge = 'bg-secondary';
        if (device.interface_type === 'WiFi') {
            connectionIcon = 'bi-wifi';
            connectionBadge = 'bg-info';
        } else if (device.interface_type === 'Ethernet') {
            connectionIcon = 'bi-ethernet';
            connectionBadge = 'bg-success';
        }

        // Determine status badge
        const statusBadge = device.active ?
            '<span class="badge online">Active</span>' :
            '<span class="badge offline">Inactive</span>';

        // Display vendor name if available, otherwise use hostname
        const displayName = device.vendor || device.hostname || 'Unknown Device';

        html += `
            <tr data-mac="${escapeHtml(device.mac_address)}">
                <td class="text-center">${index + 1}</td>
                <td>
                    <i class="bi bi-pc-display text-primary"></i> <strong>${escapeHtml(displayName)}</strong>
                    ${device.hostname && device.vendor && device.hostname !== device.vendor ? `<br><small class="text-muted">Hostname: ${escapeHtml(device.hostname)}</small>` : ''}
                </td>
                <td>${makeIPClickable(device.ip_address)}</td>
                <td><code>${escapeHtml(device.mac_address)}</code></td>
                <td class="text-center">
                    <span class="badge ${connectionBadge}">
                        <i class="${connectionIcon}"></i> ${escapeHtml(device.interface_type)}
                    </span>
                </td>
                <td class="text-center">${statusBadge}</td>
            </tr>
        `;
    });

    html += `
                </tbody>
            </table>
        </div>
    `;

    return html;
}

function renderConnectedDevices(connectedDevices) {
    if (!connectedDevices || connectedDevices.length === 0) {
        return `
            <div class="row mt-3">
                <div class="col-md-12">
                    <h6><i class="bi bi-hdd-network"></i> Connected Devices <span class="badge bg-secondary">0</span></h6>
                    <div class="alert alert-info">
                        <i class="bi bi-info-circle"></i> No devices currently connected to this ONU
                    </div>
                </div>
            </div>
        `;
    }

    let html = '<div class="row mt-3"><div class="col-md-12">';
    html += `<h6><i class="bi bi-hdd-network"></i> Connected Devices <span class="badge bg-primary">${connectedDevices.length}</span></h6>`;

    html += `
        <div class="table-responsive">
            <table class="table table-sm table-bordered table-hover table-cards" id="connected-devices-table">
                <thead class="table-light">
                    <tr>
                        <th width="4%" class="text-center">#</th>
                        <th width="18%"><i class="bi bi-pc-display"></i> Device Name</th>
                        <th width="12%"><i class="bi bi-hdd-network"></i> IP Address</th>
                        <th width="15%"><i class="bi bi-ethernet"></i> MAC Address</th>
                        <th width="10%" class="text-center"><i class="bi bi-wifi"></i> Connection</th>
                        <th width="10%" class="text-center"><i class="bi bi-check-circle"></i> Status</th>
                    </tr>
                </thead>
                <tbody>
    `;

    connectedDevices.forEach((device, index) => {
        // Determine connection type icon
        let connectionIcon = 'bi-ethernet';
        let connectionBadge = 'bg-secondary';
        if (device.interface_type === 'WiFi') {
            connectionIcon = 'bi-wifi';
            connectionBadge = 'bg-info';
        } else if (device.interface_type === 'Ethernet') {
            connectionIcon = 'bi-ethernet';
            connectionBadge = 'bg-success';
        }

        // Determine status badge
        const statusBadge = device.active ?
            '<span class="badge online">Active</span>' :
            '<span class="badge offline">Inactive</span>';

        // Display vendor name if available, otherwise use hostname
        const displayName = device.vendor || device.hostname || 'Unknown Device';

        html += `
            <tr data-mac="${escapeHtml(device.mac_address)}">
                <td class="text-center">${index + 1}</td>
                <td>
                    <i class="bi bi-pc-display text-primary"></i> <strong>${escapeHtml(displayName)}</strong>
                    ${device.hostname && device.vendor && device.hostname !== device.vendor ? `<br><small class="text-muted">Hostname: ${escapeHtml(device.hostname)}</small>` : ''}
                </td>
                <td>${makeIPClickable(device.ip_address)}</td>
                <td><code>${escapeHtml(device.mac_address)}</code></td>
                <td class="text-center">
                    <span class="badge ${connectionBadge}">
                        <i class="${connectionIcon}"></i> ${escapeHtml(device.interface_type)}
                    </span>
                </td>
                <td class="text-center">${statusBadge}</td>
            </tr>
        `;
    });

    html += `
                </tbody>
            </table>
        </div>
    `;

    html += '</div></div>';
    return html;
}

function togglePassword() {
    const hidden = document.getElementById('wifi-pass-hidden');
    const shown = document.getElementById('wifi-pass-shown');
    const icon = document.getElementById('toggle-icon');

    if (hidden.style.display === 'none') {
        hidden.style.display = 'inline';
        shown.style.display = 'none';
        icon.className = 'bi bi-eye';
    } else {
        hidden.style.display = 'none';
        shown.style.display = 'inline';
        icon.className = 'bi bi-eye-slash';
    }
}

function toggleAdminPassword() {
    const hidden = document.getElementById('admin-pass-hidden');
    const shown = document.getElementById('admin-pass-shown');
    const icon = document.getElementById('admin-toggle-icon');

    if (hidden.style.display === 'none') {
        hidden.style.display = 'inline';
        shown.style.display = 'none';
        icon.className = 'bi bi-eye';
    } else {
        hidden.style.display = 'none';
        shown.style.display = 'inline';
        icon.className = 'bi bi-eye-slash';
    }
}

function toggleTelecomPassword() {
    const hidden = document.getElementById('telecom-pass-hidden');
    const shown = document.getElementById('telecom-pass-shown');
    const icon = document.getElementById('telecom-toggle-icon');

    if (hidden.style.display === 'none') {
        hidden.style.display = 'inline';
        shown.style.display = 'none';
        icon.className = 'bi bi-eye';
    } else {
        hidden.style.display = 'none';
        shown.style.display = 'inline';
        icon.className = 'bi bi-eye-slash';
    }
}

function summonDevice() {
    document.getElementById('summon-device-id').textContent = deviceId;
    const modal = new bootstrap.Modal(document.getElementById('summonModal'), {
        backdrop: false
    });
    modal.show();
}

// ---------------------------------------------------------------------------
// REBOOT ONU
// ONU harus membalas dulu. Kalau offline / tidak membalas, reboot dibatalkan (tidak ditunda).
// ---------------------------------------------------------------------------
function rebootDevice() {
    document.getElementById('reboot-device-id').textContent = deviceId;
    const btn = document.getElementById('reboot-confirm-btn');
    if (btn) btn.disabled = false;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('rebootModal')).show();
}

async function confirmReboot() {
    const btn = document.getElementById('reboot-confirm-btn');
    const original = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;   // cegah klik ganda
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Menunggu balasan ONU...';
    }

    const result = await fetchAPI('/api/reboot-device.php', {
        method: 'POST',
        timeout: 30000,
        body: JSON.stringify({ device_id: deviceId })
    });

    if (btn) btn.innerHTML = original;
    const modal = bootstrap.Modal.getInstance(document.getElementById('rebootModal'));
    if (modal) modal.hide();

    if (result && result.success) {
        showToast(result.message || 'Perintah reboot diterima ONU', 'success', 5000);
    } else {
        showToast((result && result.message) || 'Gagal reboot ONU', 'danger', 5000);
    }
}

// Summon device specifically to get admin credentials
// Uses GenieACS task to fetch VirtualParameters (superAdmin, superPassword)
async function summonForAdminCredentials() {
    const btn = document.getElementById('get-credentials-btn');
    const statusDiv = document.getElementById('credentials-status');
    const statusText = document.getElementById('credentials-status-text');

    // Disable button and show status
    if (btn) btn.disabled = true;
    if (statusDiv) statusDiv.style.display = 'block';
    if (statusText) statusText.textContent = 'Summoning device...';

    // Summon device and request VirtualParameters for admin credentials
    const result = await fetchAPI('/api/summon-device.php', {
        method: 'POST',
        body: JSON.stringify({ device_id: deviceId })
    });

    if (result && result.success) {
        // Single toast notification with longer duration (5 seconds)
        showToast('Device summon berhasil, mengambil credentials...', 'success', 5000);

        // Show countdown in status div only (not in toast)
        let countdown = 10;
        const countdownInterval = setInterval(() => {
            countdown--;
            if (countdown > 0) {
                if (statusText) statusText.textContent = `Menunggu credentials dari device (${countdown}s)...`;
            }
        }, 1000);

        setTimeout(() => {
            clearInterval(countdownInterval);
            if (statusText) statusText.textContent = 'Refreshing device data...';

            // Save scroll position before refresh
            const currentScrollPosition = window.pageYOffset || document.documentElement.scrollTop;
            console.log('[GET-CREDENTIALS] Saving scroll position:', currentScrollPosition);

            // Store in sessionStorage to persist across reload
            sessionStorage.setItem('credentialsScrollPosition', currentScrollPosition);

            // Reload device detail
            loadDeviceDetail();
        }, 10000);
    } else {
        // Hide status and show error (longer duration for error messages)
        if (statusDiv) statusDiv.style.display = 'none';
        if (btn) btn.disabled = false;
        showToast(result.message || 'Gagal summon device', 'danger', 5000);
    }
}

async function confirmSummon() {
    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('summonModal'));
    modal.hide();

    showLoading();

    const result = await fetchAPI('/api/summon-device.php', {
        method: 'POST',
        body: JSON.stringify({ device_id: deviceId })
    });

    hideLoading();

    if (result && result.success) {
        showToast('🚀 Device summon berhasil! Menunggu device response...', 'success');

        // Wait longer for device to respond and GenieACS to fetch all parameters
        // This is especially important for admin credentials (VirtualParameters)
        let countdown = 15;
        const countdownInterval = setInterval(() => {
            countdown--;
            if (countdown > 0) {
                showToast(`⏳ Auto-refresh dalam ${countdown} detik...`, 'info');
            }
        }, 1000);

        setTimeout(() => {
            clearInterval(countdownInterval);
            showToast('🔄 Refreshing device data...', 'info');
            loadDeviceDetail();
        }, 15000);
    } else {
        showToast(result.message || 'Gagal summon device', 'danger');
    }
}

// ---- WiFi: daftar jaringan aktif (2.4GHz / 5GHz) dari ONU ----
let currentWifiNetworks = [];
let currentWifiInactive = [];
let currentWifiDeviceId = '';

function escHtmlWifi(s) {
    return String(s === null || s === undefined ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Baris "WiFi SSID" + "WiFi Password" untuk tiap jaringan aktif
function renderWifiRows(device) {
    const nets = Array.isArray(device.wifi_networks) ? device.wifi_networks : [];
    currentWifiNetworks = nets;
    currentWifiInactive = Array.isArray(device.wifi_networks_inactive) ? device.wifi_networks_inactive : [];
    currentWifiDeviceId = device.device_id;

    // Fallback: ONU yang datanya tidak punya daftar jaringan
    if (nets.length === 0) {
        const ssid = device.wifi_ssid || 'N/A';
        const pass = (device.wifi_password && device.wifi_password !== 'N/A') ? device.wifi_password : '';
        return `
            <tr>
                <th>WiFi SSID</th>
                <td>${escHtmlWifi(ssid)}
                    <button class="btn btn-sm btn-warning ms-2" onclick="openEditWiFiModal(1)">
                        <i class="bi bi-pencil"></i> Edit WiFi
                    </button>
                </td>
            </tr>
            <tr>
                <th>WiFi Password</th>
                <td>${pass ? escHtmlWifi(pass) : '<span class="text-muted">Tidak terbaca dari ONU</span>'}</td>
            </tr>`;
    }

    const activeRows = nets.map(n => {
        const label = `${escHtmlWifi(n.band)} · WLAN ${n.index}`;
        const hasPass = n.password && n.password !== '';
        const isOn = n.enabled !== false;
        return `
            <tr>
                <th>WiFi SSID<br><small class="text-muted fw-normal">${label}</small></th>
                <td>
                    ${escHtmlWifi(n.ssid)}
                    ${isOn ? '' : '<span class="badge bg-secondary ms-1">Nonaktif</span>'}
                    <button class="btn btn-sm btn-warning ms-2" onclick="openEditWiFiModal(${n.index})">
                        <i class="bi bi-pencil"></i> Edit WiFi
                    </button>
                    <button class="btn btn-sm ${isOn ? 'btn-outline-danger' : 'btn-outline-success'} ms-1" onclick="toggleWifiEnable(${n.index}, ${isOn ? 'false' : 'true'})">
                        <i class="bi bi-${isOn ? 'wifi-off' : 'wifi'}"></i> ${isOn ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                </td>
            </tr>
            <tr>
                <th>WiFi Password<br><small class="text-muted fw-normal">${label}</small></th>
                <td>
                    ${hasPass ? `
                        <span id="wifi-pass-hidden-${n.index}">********</span>
                        <span id="wifi-pass-shown-${n.index}" style="display:none;">${escHtmlWifi(n.password)}</span>
                        <button class="btn btn-sm btn-link" onclick="toggleWifiPassword(${n.index})">
                            <i id="wifi-toggle-icon-${n.index}" class="bi bi-eye"></i>
                        </button>` : '<span class="text-muted">Tidak terbaca dari ONU</span>'}
                </td>
            </tr>`;
    }).join('');

    // WLAN yang sedang nonaktif: satu baris ringkas tiap jaringan, bisa diaktifkan lagi
    const inactiveRows = currentWifiInactive.map(n => `
            <tr class="table-light">
                <th>WiFi nonaktif<br><small class="text-muted fw-normal">${escHtmlWifi(n.band)} · WLAN ${n.index}</small></th>
                <td>
                    <span class="text-muted">${escHtmlWifi(n.ssid)}</span>
                    <span class="badge bg-secondary ms-1">Nonaktif</span>
                    <button class="btn btn-sm btn-outline-success ms-2" onclick="toggleWifiEnable(${n.index}, true)">
                        <i class="bi bi-wifi"></i> Aktifkan
                    </button>
                </td>
            </tr>`).join('');

    return activeRows + inactiveRows;
}

// Aktifkan / nonaktifkan satu jaringan WiFi (mis. matikan 5GHz saja)
async function toggleWifiEnable(index, enable) {
    const net = currentWifiNetworks.concat(currentWifiInactive).find(n => n.index === index);
    const name = net ? `${net.band} · ${net.ssid} (WLAN ${index})` : `WLAN ${index}`;
    const msg = enable
        ? `Aktifkan WiFi ${name}?`
        : `Nonaktifkan WiFi ${name}?\n\nPerangkat pelanggan yang tersambung ke jaringan ini akan terputus.`;
    if (!confirm(msg)) return;

    showLoading(enable ? 'Mengaktifkan WiFi...' : 'Menonaktifkan WiFi...');
    try {
        const result = await fetchAPI('/api/toggle-wifi.php', {
            method: 'POST',
            body: JSON.stringify({ device_id: currentWifiDeviceId, wlan_index: index, enable: !!enable })
        });
        hideLoading();
        if (result && result.success) {
            showToast(result.message || 'Perintah dikirim ke ONU', 'success');
            setTimeout(() => { loadDeviceDetail(); }, 4000);
        } else {
            showToast((result && result.message) || 'Gagal mengubah status WiFi', 'danger');
        }
    } catch (error) {
        hideLoading();
        showToast('Error: ' + error.message, 'danger');
    }
}

function toggleWifiPassword(index) {
    const hidden = document.getElementById('wifi-pass-hidden-' + index);
    const shown = document.getElementById('wifi-pass-shown-' + index);
    const icon = document.getElementById('wifi-toggle-icon-' + index);
    if (!hidden || !shown) return;

    if (hidden.style.display === 'none') {
        hidden.style.display = 'inline';
        shown.style.display = 'none';
        if (icon) icon.className = 'bi bi-eye';
    } else {
        hidden.style.display = 'none';
        shown.style.display = 'inline';
        if (icon) icon.className = 'bi bi-eye-slash';
    }
}

// Isi form Edit WiFi sesuai jaringan yang dipilih di dropdown
function onEditWlanChange() {
    const idx = parseInt(document.getElementById('edit-wlan-index').value);
    const net = currentWifiNetworks.find(n => n.index === idx);

    document.getElementById('edit-wifi-password').value = '';
    if (net) {
        document.getElementById('edit-wifi-ssid').value = net.ssid;
        document.getElementById('edit-security-mode').value = net.security_mode || 'WPA2PSK';
    }
    togglePasswordField();
}

function openEditWiFiModal(wlanIndex) {
    const select = document.getElementById('edit-wlan-index');

    // Dropdown hanya berisi WLAN yang aktif di ONU ini
    select.innerHTML = '';
    if (currentWifiNetworks.length > 0) {
        currentWifiNetworks.forEach(n => {
            const opt = document.createElement('option');
            opt.value = n.index;
            opt.textContent = `WLAN ${n.index} (${n.band}) - ${n.ssid}`;
            select.appendChild(opt);
        });
    } else {
        const opt = document.createElement('option');
        opt.value = 1;
        opt.textContent = 'WLAN 1';
        select.appendChild(opt);
    }

    const wanted = parseInt(wlanIndex) || 1;
    if ([...select.options].some(o => parseInt(o.value) === wanted)) {
        select.value = String(wanted);
    }

    document.getElementById('edit-device-id').value = currentWifiDeviceId || deviceId;
    onEditWlanChange();

    // Show modal
    const modal = new bootstrap.Modal(document.getElementById('editWiFiModal'), {
        backdrop: false
    });
    modal.show();
}

function toggleEditPassword() {
    const passwordField = document.getElementById('edit-wifi-password');
    const icon = document.getElementById('edit-toggle-icon');

    if (passwordField.type === 'password') {
        passwordField.type = 'text';
        icon.className = 'bi bi-eye-slash';
    } else {
        passwordField.type = 'password';
        icon.className = 'bi bi-eye';
    }
}

function togglePasswordField() {
    const securityMode = document.getElementById('edit-security-mode').value;
    const passwordFieldGroup = document.getElementById('password-field-group');
    const passwordField = document.getElementById('edit-wifi-password');

    if (securityMode === 'None') {
        // Hide password field for Open network
        passwordFieldGroup.style.display = 'none';
        passwordField.removeAttribute('required');
        passwordField.value = ''; // Clear password value
    } else {
        // Show password field for secured network
        passwordFieldGroup.style.display = 'block';
        // Password opsional: kosong = password lama dipertahankan
        passwordField.removeAttribute('required');
    }
}

async function confirmUpdateWiFi() {
    const form = document.getElementById('editWiFiForm');

    // Validate form
    if (!form.checkValidity()) {
        form.reportValidity();
        return;
    }

    // Get form values
    const deviceId = document.getElementById('edit-device-id').value;
    const wifiSsid = document.getElementById('edit-wifi-ssid').value.trim();
    const securityMode = document.getElementById('edit-security-mode').value;
    const wifiPassword = document.getElementById('edit-wifi-password').value;
    const wlanIndex = document.getElementById('edit-wlan-index').value;

    // Validate SSID length
    if (wifiSsid.length < 1 || wifiSsid.length > 32) {
        showToast('WiFi SSID harus antara 1-32 karakter', 'danger');
        return;
    }

    // Password opsional (kosong = tidak diubah), tapi kalau diisi harus 8-63 karakter
    if (securityMode !== 'None' && wifiPassword !== '') {
        if (wifiPassword.length < 8 || wifiPassword.length > 63) {
            showToast('WiFi Password harus antara 8-63 karakter', 'danger');
            return;
        }
    }

    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('editWiFiModal'));
    modal.hide();

    // Show loading
    showLoading('Updating WiFi configuration...');

    try {
        const requestData = {
            device_id: deviceId,
            wifi_ssid: wifiSsid,
            security_mode: securityMode,
            wlan_index: parseInt(wlanIndex)
        };

        // Kirim password hanya kalau diisi dan jaringan tidak Open
        if (securityMode !== 'None' && wifiPassword !== '') {
            requestData.wifi_password = wifiPassword;
        }

        const result = await fetchAPI('/api/update-wifi-config.php', {
            method: 'POST',
            body: JSON.stringify(requestData)
        });

        hideLoading();

        if (result && result.success) {
            showToast(result.message || 'WiFi configuration updated successfully!', 'success');

            // Reload device detail after a short delay
            setTimeout(() => {
                loadDeviceDetail();
            }, 2000);
        } else {
            const errorMessage = result && result.message ? result.message : 'Failed to update WiFi configuration';
            showToast(errorMessage, 'danger');
            if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
                console.error('WiFi update failed:', result);
            }
        }
    } catch (error) {
        hideLoading();
        if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
            console.error('WiFi update error:', error);
        }
        showToast('Connection error: ' + error.message, 'danger');
    }
}

// Global variable to store WAN data for delete confirmation
let currentWANDelete = null;
let currentWANEdit = null;

// WAN Modal Functions
function openEditWANModal(wanData) {
    currentWANEdit = wanData;

    // Populate form
    document.getElementById('edit-wan-device-id').value = deviceId;
    document.getElementById('edit-wan-connection-index').value = wanData.connection_index || '';
    document.getElementById('edit-wan-connection-type').value = wanData.type === 'PPPoE' ? 'ppp' : 'ip';
    document.getElementById('edit-wan-name').value = wanData.name || '';
    document.getElementById('edit-wan-enable').value = (wanData.status === 'Connected' || wanData.status === 'Connecting') ? 'true' : 'false';

    // Show/hide PPPoE fields
    const isPPPoE = wanData.type === 'PPPoE';
    document.getElementById('edit-wan-username-group').style.display = isPPPoE ? 'block' : 'none';
    document.getElementById('edit-wan-password-group').style.display = isPPPoE ? 'block' : 'none';

    if (isPPPoE) {
        document.getElementById('edit-wan-username').value = wanData.username || '';
        document.getElementById('edit-wan-password').value = '';  // Don't prefill password
    }

    // NATEnabled may not be available in all WAN data
    if (wanData.nat_enabled !== undefined) {
        document.getElementById('edit-wan-nat').value = wanData.nat_enabled ? 'true' : 'false';
    }

    // VLAN: pakai nilai asli dari ONU, fallback ke nama WAN
    const vlanInput = document.getElementById('edit-wan-vlan');
    vlanInput.value = '';
    if (wanData.vlan_id && wanData.vlan_id !== 'N/A') {
        vlanInput.value = wanData.vlan_id;
    } else {
        const vlanMatch = (wanData.name || '').match(/VID[_-]?(\d+)/i);
        if (vlanMatch) {
            vlanInput.value = vlanMatch[1];
        }
    }
    // Simpan nilai awal: Edit hanya mengirim field yang benar-benar berubah
    currentWANEdit.original_vlan = vlanInput.value;
    currentWANEdit.original_enable = document.getElementById('edit-wan-enable').value;
    currentWANEdit.original_nat = document.getElementById('edit-wan-nat').value;
    currentWANEdit.original_username = (wanData.username && wanData.username !== 'N/A') ? wanData.username : '';

    // Check if TR069
    const isTR069 = (wanData.service_list && (wanData.service_list.toUpperCase().includes('TR069') || wanData.service_list.toUpperCase().includes('CWMP'))) ||
                    (wanData.name && (wanData.name.toUpperCase().includes('TR069') || wanData.name.toUpperCase().includes('CWMP')));

    document.getElementById('tr069-warning').style.display = isTR069 ? 'block' : 'none';

    // Show modal
    const modal = new bootstrap.Modal(document.getElementById('editWANModal'), { backdrop: false });
    modal.show();
}

async function confirmUpdateWAN() {
    const connectionIndex = document.getElementById('edit-wan-connection-index').value;
    const connectionType = document.getElementById('edit-wan-connection-type').value;
    const enable = document.getElementById('edit-wan-enable').value === 'true';
    const username = document.getElementById('edit-wan-username').value.trim();
    const password = document.getElementById('edit-wan-password').value;
    const natEnabled = document.getElementById('edit-wan-nat').value === 'true';
    const vlanId = document.getElementById('edit-wan-vlan').value;

    // Hanya kirim field yang berubah (ONU ZTE menolak seluruh perintah kalau satu parameter ditolak)
    const orig = currentWANEdit || {};
    const parameters = {};

    if (String(enable) !== String(orig.original_enable)) {
        parameters.Enable = enable;
    }
    if (String(natEnabled) !== String(orig.original_nat)) {
        parameters.NATEnabled = natEnabled;
    }
    if (connectionType === 'ppp') {
        if (username && username !== (orig.original_username || '')) {
            parameters.Username = username;
        }
        if (password) {
            parameters.Password = password;
        }
    }
    // VLAN opsional: hanya dikirim kalau diisi DAN berubah dari nilai awal
    if (vlanId && String(vlanId) !== String(orig.original_vlan || '')) {
        parameters['X_CT-COM_VLANID'] = parseInt(vlanId);
    }

    if (Object.keys(parameters).length === 0) {
        showToast('Tidak ada perubahan untuk disimpan', 'warning');
        return;
    }

    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('editWANModal'));
    modal.hide();

    showLoading('Updating WAN configuration...');

    const result = await fetchAPI('/api/update-wan-config.php', {
        method: 'POST',
        body: JSON.stringify({
            device_id: deviceId,
            connection_index: parseInt(connectionIndex),
            connection_instance: currentWANEdit ? (currentWANEdit.connection_instance || 1) : 1,
            connection_type: connectionType,
            parameters: parameters
        })
    });

    hideLoading();

    if (result && result.success) {
        showToast(result.message || 'WAN configuration updated successfully!', 'success');
        setTimeout(loadDeviceDetail, 2000);
    } else {
        showToast(result.message || 'Failed to update WAN configuration', 'danger');
    }
}

function openAddWANModal() {
    // Reset form
    document.getElementById('addWANForm').reset();
    document.getElementById('add-wan-username-group').style.display = 'none';
    document.getElementById('add-wan-password-group').style.display = 'none';
    document.getElementById('add-wan-service-custom').style.display = 'none';
    populateAddWANBindOptions();
    const bindMode = document.getElementById('add-wan-bindmode');
    if (bindMode) { bindMode.value = 'none'; }   // tipe awal belum dipilih
    toggleAddWANBindMode();

    // Show modal
    const modal = new bootstrap.Modal(document.getElementById('addWANModal'), { backdrop: false });
    modal.show();
}

function toggleAddWANFields() {
    const connectionType = document.getElementById('add-wan-type').value;
    const usernameGroup = document.getElementById('add-wan-username-group');
    const passwordGroup = document.getElementById('add-wan-password-group');

    const bindMode = document.getElementById('add-wan-bindmode');

    if (connectionType === 'ppp') {
        usernameGroup.style.display = 'block';
        passwordGroup.style.display = 'block';
    } else {
        usernameGroup.style.display = 'none';
        passwordGroup.style.display = 'none';
    }

    // Opsi "Otomatis" hanya untuk PPPoE; default PPPoE = otomatis, selain itu tanpa binding
    if (bindMode) {
        const autoOpt = bindMode.querySelector('option[value="auto"]');
        if (autoOpt) { autoOpt.disabled = connectionType !== 'ppp'; autoOpt.hidden = connectionType !== 'ppp'; }
        bindMode.value = connectionType === 'ppp' ? 'auto' : 'none';
        toggleAddWANBindMode();
    }
}

// Daftar port LAN dan SSID untuk binding manual, diambil dari data ONU yang sedang dibuka
function populateAddWANBindOptions() {
    const lanBox = document.getElementById('add-wan-bind-lan');
    const ssidBox = document.getElementById('add-wan-bind-ssid');
    if (!lanBox || !ssidBox) return;

    const ports = (currentLanDevice && currentLanDevice.lan_ports) || [];
    let lanIdx = ports.map(p => Number(p.index)).filter(n => n >= 1 && n <= 8);
    if (!lanIdx.length) lanIdx = [1, 2, 3, 4];
    lanBox.innerHTML = lanIdx.map(i =>
        '<div class="form-check"><input class="form-check-input add-wan-bind-lan" type="checkbox" value="' + i + '" id="add-wan-bind-lan-' + i + '">' +
        '<label class="form-check-label" for="add-wan-bind-lan-' + i + '">LAN ' + i + '</label></div>'
    ).join('');

    const seen = {};
    const nets = currentWifiNetworks.concat(currentWifiInactive).filter(n => {
        if (seen[n.index]) return false;
        seen[n.index] = true;
        return true;
    }).sort((a, b) => a.index - b.index);
    ssidBox.innerHTML = nets.length ? nets.map(n =>
        '<div class="form-check"><input class="form-check-input add-wan-bind-ssid" type="checkbox" value="' + n.index + '" id="add-wan-bind-ssid-' + n.index + '">' +
        '<label class="form-check-label" for="add-wan-bind-ssid-' + n.index + '">' + escHtmlWifi(n.band) + ' · ' + escHtmlWifi(n.ssid) + ' (WLAN ' + n.index + ')</label></div>'
    ).join('') : '<span class="text-muted small">Data SSID belum terbaca dari ONU.</span>';
}

function toggleAddWANBindMode() {
    const mode = document.getElementById('add-wan-bindmode');
    const box = document.getElementById('add-wan-bind-manual');
    if (mode && box) box.style.display = mode.value === 'manual' ? 'block' : 'none';
}

async function confirmAddWAN() {
    const form = document.getElementById('addWANForm');

    if (!form.checkValidity()) {
        form.reportValidity();
        return;
    }

    const connectionIndex = parseInt(document.getElementById('add-wan-index').value);
    const connectionType = document.getElementById('add-wan-type').value;
    const connectionName = document.getElementById('add-wan-name').value.trim();
    const username = document.getElementById('add-wan-username').value.trim();
    const password = document.getElementById('add-wan-password').value;
    const serviceList = document.getElementById('add-wan-service').value;
    const vlanId = parseInt(document.getElementById('add-wan-vlan').value);
    const natEnabled = document.getElementById('add-wan-nat').value === 'true';

    // Binding: otomatis (PPPoE), manual (centang sendiri), atau tanpa binding
    const bindMode = (document.getElementById('add-wan-bindmode') || {}).value || 'none';
    const bindInterfaces = [];
    if (bindMode === 'manual') {
        document.querySelectorAll('.add-wan-bind-lan:checked').forEach(c => bindInterfaces.push({ type: 'lan', index: Number(c.value) }));
        document.querySelectorAll('.add-wan-bind-ssid:checked').forEach(c => bindInterfaces.push({ type: 'ssid', index: Number(c.value) }));
        if (!bindInterfaces.length) {
            showToast('Pilih minimal satu LAN atau SSID, atau ganti ke "Tanpa binding".', 'warning');
            return;
        }
    }

    // Build parameters
    const parameters = {
        Enable: true,
        ConnectionType: 'IP_Routed',
        NATEnabled: natEnabled
    };

    // VLAN dan Service opsional: hanya dikirim kalau diisi
    if (!isNaN(vlanId) && vlanId > 0) {
        parameters['X_CT-COM_VLANID'] = vlanId;
    }
    // "Paksa tanpa VLAN": hanya kalau VLAN dikosongkan (kalau VLAN diisi, VLAN itu yang dipakai)
    const forceNoVlan = (isNaN(vlanId) || vlanId <= 0) && document.getElementById('add-wan-novlan').checked;
    const svc = serviceList === 'CUSTOM' ? document.getElementById('add-wan-service-custom').value.trim() : serviceList;
    if (svc) {
        parameters['X_CT-COM_ServiceList'] = svc;
    }

    if (connectionType === 'ppp') {
        if (!username || !password) {
            showToast('Username and password are required for PPPoE connections', 'danger');
            return;
        }
        parameters.Username = username;
        parameters.Password = password;
    }

    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('addWANModal'));
    modal.hide();

    showLoading('Creating WAN connection...');

    const result = await fetchAPI('/api/add-wan-config.php', {
        method: 'POST',
        body: JSON.stringify({
            device_id: deviceId,
            connection_index: connectionIndex,
            connection_type: connectionType,
            name: connectionName,
            parameters: parameters,
            no_vlan: forceNoVlan,
            auto_bind_lan: connectionType === 'ppp' && bindMode === 'auto',
            bind_interfaces: bindInterfaces
        })
    });

    hideLoading();

    if (result && result.success) {
        showToast(result.message || 'WAN connection created successfully!', 'success');
        setTimeout(loadDeviceDetail, 2000);
        // Huawei: binding dikirim di sesi terpisah setelah WAN terbentuk (kalau digabung ONU menimpanya)
        if (result.bind_deferred) {
            sendDeferredWanBind(deviceId, result.bind_deferred);
        }
    } else {
        showToast(result.message || 'Failed to create WAN connection', 'danger');
    }
}

// Kirim binding LAN/SSID setelah WAN terbentuk. Tunggu ONU memproses pembuatan WAN (~30 dtk),
// lalu coba tiap 15 dtk sampai WAN terbaca di GenieACS (maks 6 kali).
function sendDeferredWanBind(deviceId, bind, attempt) {
    attempt = attempt || 0;
    const delay = attempt === 0 ? 30000 : 15000;
    setTimeout(async () => {
        let res = null;
        try {
            res = await fetchAPI('/api/bind-wan.php', {
                method: 'POST',
                body: JSON.stringify({ device_id: deviceId, connection_path: bind.path, lan: bind.lan, ssid: bind.ssid })
            });
        } catch (e) {
            res = null;
        }
        if (res && res.success) {
            showToast(res.message + '. Cek kolom binding di kartu WAN setelah ONU memproses.', 'success');
            setTimeout(loadDeviceDetail, 25000);
        } else if (res && res.ready === false && attempt < 6) {
            sendDeferredWanBind(deviceId, bind, attempt + 1);
        } else {
            showToast((res && res.message) || 'Binding LAN/SSID gagal dikirim', 'danger');
        }
    }, delay);
}

function openDeleteWANModal(wanData) {
    currentWANDelete = wanData;

    // Check if TR069
    const isTR069 = (wanData.service_list && (wanData.service_list.toUpperCase().includes('TR069') || wanData.service_list.toUpperCase().includes('CWMP'))) ||
                    (wanData.name && (wanData.name.toUpperCase().includes('TR069') || wanData.name.toUpperCase().includes('CWMP')));

    if (isTR069) {
        document.getElementById('delete-wan-normal-warning').style.display = 'none';
        document.getElementById('delete-wan-tr069-warning').style.display = 'block';
        document.getElementById('delete-wan-tr069-name').textContent = wanData.name;
        document.getElementById('delete-wan-tr069-service').textContent = wanData.service_list || 'N/A';
        document.getElementById('delete-wan-tr069-confirm').checked = false;
    } else {
        document.getElementById('delete-wan-normal-warning').style.display = 'block';
        document.getElementById('delete-wan-tr069-warning').style.display = 'none';
        document.getElementById('delete-wan-name').textContent = wanData.name;
        document.getElementById('delete-wan-service').textContent = wanData.service_list || 'N/A';
    }

    // Show modal
    const modal = new bootstrap.Modal(document.getElementById('deleteWANModal'), { backdrop: false });
    modal.show();
}

async function confirmDeleteWAN() {
    if (!currentWANDelete) return;

    // Check if TR069 and needs confirmation
    const isTR069 = (currentWANDelete.service_list && (currentWANDelete.service_list.toUpperCase().includes('TR069') || currentWANDelete.service_list.toUpperCase().includes('CWMP'))) ||
                    (currentWANDelete.name && (currentWANDelete.name.toUpperCase().includes('TR069') || currentWANDelete.name.toUpperCase().includes('CWMP')));

    if (isTR069 && !document.getElementById('delete-wan-tr069-confirm').checked) {
        showToast('Please confirm that you understand the risks before deleting TR069 connection', 'warning');
        return;
    }

    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('deleteWANModal'));
    modal.hide();

    showLoading('Deleting WAN connection...');

    const result = await fetchAPI('/api/delete-wan-config.php', {
        method: 'POST',
        body: JSON.stringify({
            device_id: deviceId,
            connection_index: currentWANDelete.connection_index,
            connection_instance: currentWANDelete.connection_instance || 1,
            connection_type: currentWANDelete.type === 'PPPoE' ? 'ppp' : 'ip',
            connection_name: currentWANDelete.name,
            service_list: currentWANDelete.service_list || '',
            confirm_tr069_delete: isTR069
        })
    });

    hideLoading();

    if (result && result.success) {
        showToast(result.message || 'WAN connection deleted successfully!', 'success');
        setTimeout(loadDeviceDetail, 2000);
    } else if (result && result.requires_confirmation) {
        showToast('TR069 connection deletion blocked - please confirm deletion', 'warning');
    } else {
        showToast(result.message || 'Failed to delete WAN connection', 'danger');
    }

    currentWANDelete = null;
}

// DHCP Modal Functions
function openEditDHCPModal(dhcpData) {
    // Populate form
    const dhcpEnabled = dhcpData.enabled === true || dhcpData.enabled === 'true';
    document.getElementById('edit-dhcp-enable').value = dhcpEnabled ? 'true' : 'false';
    document.getElementById('edit-dhcp-min-address').value = dhcpData.min_address || '';
    document.getElementById('edit-dhcp-max-address').value = dhcpData.max_address || '';
    document.getElementById('edit-dhcp-subnet-mask').value = dhcpData.subnet_mask || '';
    document.getElementById('edit-dhcp-gateway').value = dhcpData.gateway || '';
    document.getElementById('edit-dhcp-dns').value = dhcpData.dns_servers || '';
    document.getElementById('edit-dhcp-lease-time').value = dhcpData.lease_time || '';

    // Show/hide fields
    toggleDHCPFields();

    // Show modal
    const modal = new bootstrap.Modal(document.getElementById('editDHCPModal'), { backdrop: false });
    modal.show();
}

function toggleDHCPFields() {
    const dhcpEnabled = document.getElementById('edit-dhcp-enable').value === 'true';
    document.getElementById('dhcp-config-fields').style.display = dhcpEnabled ? 'block' : 'none';
}

async function confirmUpdateDHCP() {
    const dhcpEnabled = document.getElementById('edit-dhcp-enable').value === 'true';

    const parameters = {
        DHCPServerEnable: dhcpEnabled
    };

    if (dhcpEnabled) {
        parameters.MinAddress = document.getElementById('edit-dhcp-min-address').value.trim();
        parameters.MaxAddress = document.getElementById('edit-dhcp-max-address').value.trim();
        parameters.SubnetMask = document.getElementById('edit-dhcp-subnet-mask').value.trim();
        parameters.IPRouters = document.getElementById('edit-dhcp-gateway').value.trim();
        parameters.DNSServers = document.getElementById('edit-dhcp-dns').value.trim();

        const leaseTime = document.getElementById('edit-dhcp-lease-time').value.trim();
        if (leaseTime) {
            parameters.DHCPLeaseTime = parseInt(leaseTime);
        }
    }

    // Close modal
    const modal = bootstrap.Modal.getInstance(document.getElementById('editDHCPModal'));
    modal.hide();

    showLoading('Updating DHCP configuration...');

    const result = await fetchAPI('/api/update-dhcp-config.php', {
        method: 'POST',
        body: JSON.stringify({
            device_id: deviceId,
            parameters: parameters
        })
    });

    hideLoading();

    if (result && result.success) {
        showToast(result.message || 'DHCP configuration updated successfully!', 'success');
        setTimeout(loadDeviceDetail, 2000);
    } else {
        showToast(result.message || 'Failed to update DHCP configuration', 'danger');
    }
}

// Tags Management Functions
function updateTagsBadge(tags) {
    const badgeElement = document.getElementById('device-tags-badge');
    if (tags && tags.length > 0) {
        const tagBadges = tags.map(tag => `<span class="badge bg-info ms-1">${escapeHtml(tag)}</span>`).join('');
        badgeElement.innerHTML = tagBadges;
    } else {
        badgeElement.innerHTML = '';
    }
}

function showAddTagModal() {
    const modal = new bootstrap.Modal(document.getElementById('addTagModal'));
    document.getElementById('addTagName').value = '';
    modal.show();
}

async function addTagToDevice() {
    const tagName = document.getElementById('addTagName').value.trim();

    if (!tagName) {
        showToast('Please enter a tag name', 'warning');
        return;
    }

    const result = await fetchAPI('/api/bulk-tag.php', {
        method: 'POST',
        body: JSON.stringify({
            action: 'add',
            device_ids: [deviceId],
            tag: tagName
        })
    });

    if (result && result.success) {
        showToast(`Tag "${tagName}" added successfully`, 'success');
        bootstrap.Modal.getInstance(document.getElementById('addTagModal')).hide();
        loadDeviceDetail(); // Reload to show new tag
    } else {
        showToast(result.message || 'Failed to add tag', 'danger');
    }
}

function showRemoveTagModal() {
    fetchAPI('/api/get-device-detail.php?device_id=' + encodeURIComponent(deviceId))
        .then(result => {
            if (result && result.success && result.device.tags && result.device.tags.length > 0) {
                const tagsList = document.getElementById('deviceTagsList');
                tagsList.innerHTML = result.device.tags.map(tag =>
                    `<button class="btn btn-sm btn-outline-warning me-2 mb-2" data-tag="${escapeHtml(tag)}" onclick="removeTagFromDevice(this.dataset.tag)">
                        <i class="bi bi-x-circle"></i> ${escapeHtml(tag)}
                    </button>`
                ).join('');

                document.getElementById('removeTagContent').style.display = 'block';
                document.getElementById('noTagsMessage').style.display = 'none';
            } else {
                document.getElementById('removeTagContent').style.display = 'none';
                document.getElementById('noTagsMessage').style.display = 'block';
            }

            const modal = new bootstrap.Modal(document.getElementById('removeTagModal'));
            modal.show();
        });
}

async function removeTagFromDevice(tagName) {
    if (!confirm(`Remove tag "${tagName}"?`)) {
        return;
    }

    const result = await fetchAPI('/api/bulk-tag.php', {
        method: 'POST',
        body: JSON.stringify({
            action: 'remove',
            device_ids: [deviceId],
            tag: tagName
        })
    });

    if (result && result.success) {
        showToast(`Tag "${tagName}" removed successfully`, 'success');
        bootstrap.Modal.getInstance(document.getElementById('removeTagModal')).hide();
        loadDeviceDetail(); // Reload to update tags
    } else {
        showToast(result.message || 'Failed to remove tag', 'danger');
    }
}

document.addEventListener('DOMContentLoaded', function() {
    loadDeviceDetail(); // Initial load (manual, scroll to top)
    // Auto-refresh dimatikan: data hanya dimuat saat halaman dibuka / setelah aksi
});

// ============================================================
// LAN PORTS TAB
// ============================================================
let currentLanDevice = null;

function escHtmlLan(v) {
    return String(v === null || v === undefined ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatLanBytes(n) {
    if (n === null || n === undefined || isNaN(n)) return '-';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = Number(n);
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(2)) + ' ' + units[i];
}

function formatLanCount(n) {
    if (n === null || n === undefined || isNaN(n)) return '-';
    return Number(n).toLocaleString('id-ID');
}

// Ubah data port jadi label siap tampil
function describeLanPort(port) {
    const status = String(port.status || 'Unknown');
    const isUp = status.toLowerCase() === 'up';
    const isDisabled = status.toLowerCase() === 'disabled' || port.enabled === false;

    let badgeClass = 'danger', badgeText = 'Down', badgeIcon = 'bi-x-circle';
    if (isUp) { badgeClass = 'success'; badgeText = 'Up'; badgeIcon = 'bi-check-circle'; }
    else if (isDisabled) { badgeClass = 'secondary'; badgeText = 'Disabled'; badgeIcon = 'bi-slash-circle'; }
    else if (status.toLowerCase() === 'unknown') { badgeClass = 'warning'; badgeText = 'Unknown'; badgeIcon = 'bi-question-circle'; }

    // Kecepatan: angka (10/100/1000) -> "100 Mbps", Auto -> Auto-Negotiation
    let speed = 'Auto-Negotiation';
    const br = port.bit_rate;
    if (br !== null && br !== undefined && br !== '' && String(br).toLowerCase() !== 'auto') {
        speed = /^\d+$/.test(String(br)) ? (Number(br) >= 1000 ? (Number(br) / 1000) + ' Gbps' : br + ' Mbps') : String(br);
    }
    let duplex = 'Automatic';
    if (port.duplex) {
        const d = String(port.duplex).toLowerCase();
        duplex = d === 'auto' ? 'Automatic' : (d === 'full' ? 'Full Duplex' : (d === 'half' ? 'Half Duplex' : String(port.duplex)));
    }

    return { isUp, isDisabled, badgeClass, badgeText, badgeIcon, speed, duplex };
}

function renderLanPortsTab(ports) {
    if (!Array.isArray(ports) || ports.length === 0) {
        return `
            <div class="alert alert-info">
                <i class="bi bi-info-circle"></i>
                Data port LAN belum tersedia di GenieACS untuk ONU ini.
                <button class="btn btn-sm btn-primary ms-2" onclick="refreshLanPorts()">
                    <i class="bi bi-arrow-clockwise"></i> Ambil dari ONU
                </button>
            </div>`;
    }

    const total = ports.length;
    const active = ports.filter(p => describeLanPort(p).isUp).length;

    let rows = '';
    ports.forEach(port => {
        const d = describeLanPort(port);
        const statusBadge = d.isUp
            ? '<span class="badge online">Up</span>'
            : '<span class="badge offline">' + escHtmlLan(d.badgeText) + '</span>';
        const power = port.enabled
            ? '<span class="badge online">Enable</span>'
            : '<span class="badge offline">Disable</span>';
        const oper = d.isUp
            ? '<span class="badge online">Active</span>'
            : '<span class="badge offline">Inactive</span>';
        rows += `
            <tr>
                <td class="cell-title"><strong>Port ${port.index}</strong></td>
                <td>${statusBadge}</td>
                <td>${escHtmlLan(d.speed)}</td>
                <td>${escHtmlLan(d.duplex)}</td>
                <td>${power}</td>
                <td>${oper}</td>
                <td><code>${escHtmlLan(port.mac || '-')}</code></td>
                <td><small>${formatLanBytes(port.bytes_sent)} / ${formatLanBytes(port.bytes_received)}</small></td>
                <td class="text-center cell-actions">
                    <button class="btn btn-sm btn-outline-primary" onclick="openEditLanPort(${port.index})" title="Edit Port ${port.index}">
                        <i class="bi bi-pencil-square"></i>
                    </button>
                </td>
            </tr>`;
    });

    return `
        <div class="d-flex justify-content-between align-items-center mb-3">
            <h6 class="mb-0"><i class="bi bi-ethernet"></i> Ether UNI
                <small class="text-muted ms-2">${total} total &bull; ${active} active &bull; ${total - active} inactive</small>
            </h6>
            <button id="lan-refresh-btn" class="btn btn-sm btn-primary" onclick="refreshLanPorts()" title="Ambil status terbaru dari ONU">
                <i class="bi bi-arrow-clockwise"></i> Refresh
            </button>
        </div>
        <div class="table-responsive">
            <table class="table table-sm table-bordered align-middle text-center table-cards">
                <thead class="table-light">
                    <tr>
                        <th>Port</th><th>Status</th><th>Speed</th><th>Duplex</th>
                        <th>Port Power</th><th>Operational</th><th>MAC Address</th><th>Sent / Received</th><th>Aksi</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>`;
}

// Minta ONU kirim status port terbaru, lalu muat ulang tampilan
async function refreshLanPorts() {
    const btn = document.getElementById('lan-refresh-btn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Mengambil...'; }

    const result = await fetchAPI('/api/refresh-lan-ports.php', {
        method: 'POST',
        body: JSON.stringify({ device_id: deviceId }),
        timeout: 20000
    });

    if (result && result.success) {
        showToast(result.message || 'Status port diperbarui', 'success');
        // beri jeda singkat supaya GenieACS selesai menyimpan nilai baru
        setTimeout(() => loadDeviceDetail(true), 1200);
    } else {
        showToast((result && result.message) || 'Gagal mengambil status port', 'danger');
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh'; }
    }
}


// ---------- Edit port LAN (enable/disable, kecepatan, duplex) ----------
function ensureLanPortModal() {
    if (document.getElementById('editLanPortModal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div class="modal fade" id="editLanPortModal" tabindex="-1" aria-hidden="true" data-bs-backdrop="false">
        <div class="modal-dialog">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title"><i class="bi bi-ethernet"></i> Edit <span id="lan-edit-title">Port</span></h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <input type="hidden" id="lan-edit-index">
                    <div class="mb-3">
                        <label class="form-label">Port Power</label>
                        <select class="form-select" id="lan-edit-enabled" onchange="onLanPowerChange()">
                            <option value="1">Enable</option>
                            <option value="0">Disable</option>
                        </select>
                    </div>
                    <div id="lan-edit-warning" class="alert alert-warning" style="display:none;">
                        <i class="bi bi-exclamation-triangle"></i>
                        Port dimatikan: perangkat pelanggan yang tersambung ke port ini akan putus.
                    </div>
                    <div class="mb-3">
                        <label class="form-label">Kecepatan (Speed)</label>
                        <select class="form-select" id="lan-edit-speed">
                            <option value="Auto">Auto-Negotiation</option>
                            <option value="10">10 Mbps</option>
                            <option value="100">100 Mbps</option>
                            <option value="1000">1000 Mbps (1 Gbps)</option>
                        </select>
                    </div>
                    <div class="mb-3">
                        <label class="form-label">Duplex</label>
                        <select class="form-select" id="lan-edit-duplex">
                            <option value="Auto">Automatic</option>
                            <option value="Half">Half Duplex</option>
                            <option value="Full">Full Duplex</option>
                        </select>
                    </div>
                    <small class="text-muted">Hanya nilai yang kamu ubah yang dikirim ke ONU. Beberapa ONU menolak perubahan kecepatan atau duplex.</small>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Batal</button>
                    <button type="button" class="btn btn-primary" id="lan-edit-save" onclick="confirmUpdateLanPort()">
                        <i class="bi bi-check-lg"></i> Simpan
                    </button>
                </div>
            </div>
        </div>
    </div>`;
    document.body.appendChild(wrap.firstElementChild);
}

function onLanPowerChange() {
    const off = document.getElementById('lan-edit-enabled').value === '0';
    document.getElementById('lan-edit-warning').style.display = off ? 'block' : 'none';
}

function openEditLanPort(portIndex) {
    const ports = (currentLanDevice && currentLanDevice.lan_ports) || [];
    const port = ports.find(p => Number(p.index) === Number(portIndex));
    if (!port) { showToast('Data port tidak ditemukan', 'danger'); return; }

    ensureLanPortModal();
    document.getElementById('lan-edit-title').textContent = 'Port ' + port.index;
    document.getElementById('lan-edit-index').value = port.index;
    document.getElementById('lan-edit-enabled').value = port.enabled ? '1' : '0';

    const br = String(port.bit_rate || 'Auto');
    const speedSel = document.getElementById('lan-edit-speed');
    speedSel.value = ['10', '100', '1000'].includes(br) ? br : 'Auto';

    const dx = String(port.duplex || 'Auto').toLowerCase();
    document.getElementById('lan-edit-duplex').value = dx === 'full' ? 'Full' : (dx === 'half' ? 'Half' : 'Auto');

    // simpan nilai awal supaya hanya yang berubah yang dikirim
    const modalEl = document.getElementById('editLanPortModal');
    modalEl.dataset.origEnabled = port.enabled ? '1' : '0';
    modalEl.dataset.origSpeed = speedSel.value;
    modalEl.dataset.origDuplex = document.getElementById('lan-edit-duplex').value;

    onLanPowerChange();
    bootstrap.Modal.getOrCreateInstance(modalEl, { backdrop: false }).show();
}

async function confirmUpdateLanPort() {
    const modalEl = document.getElementById('editLanPortModal');
    const portIndex = parseInt(document.getElementById('lan-edit-index').value, 10);
    const enabled = document.getElementById('lan-edit-enabled').value;
    const speed = document.getElementById('lan-edit-speed').value;
    const duplex = document.getElementById('lan-edit-duplex').value;

    const payload = { device_id: deviceId, port_index: portIndex };
    if (enabled !== modalEl.dataset.origEnabled) payload.enabled = (enabled === '1');
    if (speed !== modalEl.dataset.origSpeed) payload.speed = speed;
    if (duplex !== modalEl.dataset.origDuplex) payload.duplex = duplex;

    if (Object.keys(payload).length === 2) {
        showToast('Tidak ada perubahan untuk disimpan', 'info');
        return;
    }
    if (payload.enabled === false && !confirm('Matikan Port ' + portIndex + '? Perangkat yang tersambung akan putus.')) {
        return;
    }

    const btn = document.getElementById('lan-edit-save');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Mengirim...';

    const result = await fetchAPI('/api/update-lan-port.php', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeout: 30000
    });

    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-check-lg"></i> Simpan';

    if (result && result.success) {
        bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        showToast(result.message || 'Perintah dikirim', 'success', 5000);
        setTimeout(() => loadDeviceDetail(true), 4000);
    } else {
        showToast((result && result.message) || 'Gagal mengirim perintah', 'danger', 5000);
    }
}