/* ============================================================
   STOCK Inventory Management System — Frontend Logic (Part 1 of 5)
   ============================================================ */

const STOCK_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbw_nGsJN2WRN8-OblcYX4nedzo5J4WdJsG3jlj9Itooqyl3IZVLGELdoPsc4hguw-2fig/exec'
};

// ═══ GLOBALS ════════════════════════════════════════════════════════════════
var STOCK_SESSION          = null;
var STOCK_isAdmin          = false;
var STOCK_isDev            = false;
var STOCK_COLS             = { inventory: 9, products: 8, users: 9, logs: 7, dashboard: 5 };
var STOCK_pendingInventory = [];
var STOCK_pendingProducts  = [];
var STOCK_editingInvIndex  = -1;
var STOCK_editingProdIndex = -1;
var STOCK_toggleTarget     = {};
var STOCK_TIMEOUT_MS       = 5 * 60 * 1000;
var STOCK_lastActivity     = Date.now();
var STOCK_timeoutWatcher   = null;
var STOCK_activeRequests   = 0;

// ═══ FETCH API BRIDGE (Replaces google.script.run + Attaches Session Token) ═
async function STOCK_apiCall(action, args) {
  var token = (STOCK_SESSION && STOCK_SESSION.token) || localStorage.getItem('STOCK_token') || '';
  var res = await fetch(STOCK_CONFIG.API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: action,
      token: token,
      args: args || []
    })
  });

  if (!res.ok) {
    throw new Error('Network error (' + res.status + ')');
  }

  var json = await res.json();
  if (!json.ok) {
    if (json.error && json.error.indexOf('Unauthorized') !== -1 && STOCK_SESSION) {
      STOCK_autoLogout();
    }
    throw new Error(json.error || 'Server error');
  }
  return json.data;
}

// ═══ UI HELPERS & ACTIVITY TIMEOUT WATCHER ══════════════════════════════════
function STOCK_btnLoading(btn) {
  btn.disabled = true;
  btn._t = btn.innerHTML;
  btn.innerHTML = '<span class="btn-spinner"></span>' + btn._t;
}

function STOCK_tableLoading(tableId, cols) {
  document.getElementById(tableId).innerHTML =
    '<tr class="table-loading-row"><td colspan="' + cols + '"><div class="table-spinner"></div></td></tr>';
}

function STOCK_resetActivity() {
  STOCK_lastActivity = Date.now();
}

function STOCK_startActivityWatcher() {
  STOCK_lastActivity = Date.now();
  ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(function(e) {
    document.addEventListener(e, STOCK_resetActivity, true);
  });
  STOCK_timeoutWatcher = setInterval(function() {
    if (!STOCK_SESSION) return;
    if (Date.now() - STOCK_lastActivity >= STOCK_TIMEOUT_MS) STOCK_autoLogout();
  }, 30000);
}

function STOCK_stopActivityWatcher() {
  if (STOCK_timeoutWatcher) {
    clearInterval(STOCK_timeoutWatcher);
    STOCK_timeoutWatcher = null;
  }
  ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(function(e) {
    document.removeEventListener(e, STOCK_resetActivity, true);
  });
}

function STOCK_autoLogout() {
  STOCK_stopActivityWatcher();
  if (STOCK_SESSION) {
    STOCK_apiCall('logout', [STOCK_SESSION.token]).catch(function() {});
  }
  document.querySelectorAll('.modal-overlay').forEach(function(m) { m.classList.remove('show'); });
  STOCK_SESSION = null;
  STOCK_isAdmin = false;
  STOCK_isDev   = false;
  localStorage.removeItem('STOCK_token');
  ['inventory-table', 'products-table', 'users-table', 'logs-table',
   'dashboard-activity', 'dashboard-stats', 'reports-stats'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  document.getElementById('report-result').style.display = 'none';
  document.querySelectorAll('.report-admin-only').forEach(function(el) { el.style.display = 'none'; });
  document.getElementById('app').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  document.getElementById('login-username').value = '';
  document.getElementById('login-password').value = '';
  STOCK_showModal('modal-timeout');
}

// ═══ LOADER & RUNNER WRAPPER ════════════════════════════════════════════════
function STOCK_showLoader() {
  STOCK_activeRequests++;
  var el = document.getElementById('stock-loader');
  el.style.width = '70%';
  el.style.opacity = '1';
  document.querySelectorAll('button:not(.logout-btn)').forEach(function(b) {
    if (!b.dataset.loaderDisabled) {
      b.dataset.loaderDisabled = '1';
      b.disabled = true;
    }
  });
}

function STOCK_hideLoader() {
  STOCK_activeRequests = Math.max(0, STOCK_activeRequests - 1);
  if (STOCK_activeRequests > 0) return;
  var el = document.getElementById('stock-loader');
  el.style.width = '100%';
  setTimeout(function() {
    el.style.opacity = '0';
    setTimeout(function() { el.style.width = '0'; }, 300);
  }, 150);
  document.querySelectorAll('[data-loader-disabled]').forEach(function(b) {
    b.disabled = false;
    delete b.dataset.loaderDisabled;
  });
}

function STOCK_run(action, args, successFn, failureFn) {
  var btn = document.activeElement;
  var isBtn = btn && btn.tagName === 'BUTTON';

  if (isBtn) {
    btn.disabled = true;
    btn._t = btn.innerHTML;
    btn.innerHTML = '<span class="btn-spinner"></span>' + btn._t;
  } else {
    STOCK_showLoader();
  }

  STOCK_apiCall(action, args)
    .then(function(r) {
      if (isBtn) { btn.disabled = false; btn.innerHTML = btn._t; }
      else STOCK_hideLoader();
      if (successFn) successFn(r);
    })
    .catch(function(e) {
      if (isBtn) { btn.disabled = false; btn.innerHTML = btn._t; }
      else STOCK_hideLoader();
      if (failureFn) {
        if (!STOCK_isDev && e.message) {
          e.message = e.message.replace(/^(Error: )?STOCK_[a-zA-Z_]+: /, '');
        }
        failureFn(e);
      }
    });
}

// ═══ NAVIGATION ═════════════════════════════════════════════════════════════
var NAV_ITEMS = [
  { id: 'dashboard',  label: 'Dashboard',    icon: '📊', roles: ['Developer', 'Admin', 'Employee'] },
  { id: 'inventory',  label: 'Inventory',    icon: '📦', roles: ['Developer', 'Admin', 'Employee'] },
  { id: 'products',   label: 'Products',     icon: '🏷️', roles: ['Developer', 'Admin', 'Employee'] },
  { id: 'users',      label: 'Users',        icon: '👥', roles: ['Developer', 'Admin'] },
  { id: 'logs',       label: 'Activity Log', icon: '📋', roles: ['Developer', 'Admin'] },
  { id: 'reports',    label: 'Reports',      icon: '📈', roles: ['Developer', 'Admin'] },
  { id: 'management', label: 'Management',   icon: '💼', roles: ['Developer', 'Admin'] }
];

function STOCK_buildNav() {
  var nav = document.getElementById('sidebar-nav');
  nav.innerHTML = '';
  NAV_ITEMS.forEach(function(item) {
    if (STOCK_SESSION && item.roles.indexOf(STOCK_SESSION.role) === -1) return;
    var d = document.createElement('div');
    d.className = 'nav-item';
    d.innerHTML = item.icon + ' <span>' + item.label + '</span>';
    d.onclick = function() { STOCK_navigate(item.id); };
    d.id = 'nav-' + item.id;
    nav.appendChild(d);
  });
}

function STOCK_navigate(id) {
  document.querySelectorAll('.nav-item').forEach(function(el) { el.classList.remove('active'); });
  var n = document.getElementById('nav-' + id);
  if (n) n.classList.add('active');
  document.querySelectorAll('.page').forEach(function(el) { el.classList.remove('active'); });
  var p = document.getElementById('page-' + id);
  if (p) p.classList.add('active');
  var it = NAV_ITEMS.find(function(x) { return x.id === id; });
  document.getElementById('page-title').textContent = it ? it.label : id;

  if (id === 'dashboard') STOCK_loadDashboard();
  if (id === 'inventory') STOCK_refreshInventory();
  if (id === 'products')  { STOCK_refreshProducts(); STOCK_populateGroupDropdowns(); STOCK_loadProductColors(); }
  if (id === 'users')      STOCK_refreshUsers();
  if (id === 'logs')       STOCK_refreshLogs();
  if (id === 'reports')    STOCK_loadReports();
  if (id === 'management') MNG_loadSubView('overview', document.querySelector('.mng-tab[data-mng="overview"]'));
}

function STOCK_toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('collapsed');
}

// ═══ MODALS & AUTH ══════════════════════════════════════════════════════════
function STOCK_showModal(id) {
  document.getElementById(id).classList.add('show');
}

function STOCK_closeModal(id) {
  document.getElementById(id).classList.remove('show');
  document.querySelectorAll('#' + id + ' .error, #' + id + ' .success').forEach(function(el) {
    el.style.display = 'none';
    el.textContent = '';
  });
  document.querySelectorAll('#' + id + ' input[type="password"]').forEach(function(el) {
    el.value = '';
  });
}

function STOCK_login() {
  var username = document.getElementById('login-username').value.trim();
  var password = document.getElementById('login-password').value;
  var errEl  = document.getElementById('login-error');
  var btn    = document.getElementById('login-btn');
  var btnTxt = document.getElementById('login-btn-text');
  var spnr   = document.getElementById('login-spinner');
  errEl.style.display = 'none';

  if (!username || !password) {
    errEl.textContent = 'Please enter username and password.';
    errEl.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btnTxt.textContent = 'Logging in...';
  spnr.style.display = 'inline-block';

  STOCK_apiCall('login', [username, password])
    .then(function(result) {
      btn.disabled = false;
      btnTxt.textContent = 'Sign In';
      spnr.style.display = 'none';
      if (!result) {
        errEl.textContent = 'Invalid username or password.';
        errEl.style.display = 'block';
        return;
      }
      STOCK_SESSION = result;
      localStorage.setItem('STOCK_token', result.token);
      STOCK_isAdmin = (result.role === 'Developer' || result.role === 'Admin');
      STOCK_isDev   = (result.role === 'Developer');
      STOCK_showApp();
    })
    .catch(function(e) {
      btn.disabled = false;
      btnTxt.textContent = 'Sign In';
      spnr.style.display = 'none';
      errEl.textContent = 'Login failed: ' + e.message;
      errEl.style.display = 'block';
    });
}

function STOCK_showApp() {
  document.getElementById('login-page').style.display = 'none';
  document.getElementById('app').style.display = 'flex';
  document.getElementById('header-username').textContent = STOCK_SESSION.username;
  document.getElementById('header-role').textContent     = STOCK_SESSION.role;
  STOCK_buildNav();
  STOCK_navigate('dashboard');
  if (STOCK_isAdmin) {
    document.querySelectorAll('.report-admin-only').forEach(function(el) { el.style.display = 'block'; });
  }
  STOCK_startActivityWatcher();
}

function STOCK_logout() {
  if (STOCK_SESSION) {
    STOCK_apiCall('logout', [STOCK_SESSION.token]).catch(function() {});
  }
  localStorage.removeItem('STOCK_token');
  STOCK_stopActivityWatcher();
  STOCK_SESSION = null;
  STOCK_isAdmin = false;
  STOCK_isDev   = false;
  ['inventory-table', 'products-table', 'users-table', 'logs-table',
   'dashboard-activity', 'dashboard-stats', 'reports-stats'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  document.getElementById('report-result').style.display = 'none';
  document.querySelectorAll('.report-admin-only').forEach(function(el) { el.style.display = 'none'; });
  document.getElementById('app').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  document.getElementById('login-username').value = '';
  document.getElementById('login-password').value = '';
  document.querySelectorAll('.modal-overlay').forEach(function(m) { m.classList.remove('show'); });
}
// ═══ DASHBOARD & TOGGLE ACTIVE ═════════════════════════════════════════════
function STOCK_loadDashboard() {
  var role       = STOCK_SESSION ? STOCK_SESSION.role : '';
  var actSection = document.getElementById('dashboard-activity-section');
  document.getElementById('dashboard-stats').innerHTML =
    '<div class="stat-card" style="text-align:center;grid-column:1/-1"><div class="table-spinner" style="margin:0 auto"></div><div class="label" style="margin-top:8px">Loading…</div></div>';
  if (actSection) {
    document.getElementById('dashboard-activity').innerHTML =
      '<tr class="table-loading-row"><td colspan="' + STOCK_COLS.dashboard + '"><div class="table-spinner"></div></td></tr>';
  }
  STOCK_run('getDashboardData', [], function(d) {
    document.getElementById('dashboard-stats').innerHTML =
      '<div class="stat-card"><div class="label">Total Products</div><div class="value accent">' + (d.totalProducts || 0) + '</div></div>' +
      '<div class="stat-card"><div class="label">Inventory Items</div><div class="value">' + (d.totalInventory || 0) + '</div></div>' +
      '<div class="stat-card"><div class="label">Low Stock</div><div class="value warning">' + (d.lowStock || 0) + '</div></div>' +
      '<div class="stat-card"><div class="label">Out of Stock</div><div class="value danger">' + (d.outOfStock || 0) + '</div></div>';
    if (role === 'Employee') {
      actSection.style.display = 'none';
    } else {
      actSection.style.display = '';
      var tb = document.getElementById('dashboard-activity');
      tb.innerHTML = '';
      (d.recentActivity || []).slice(0, 10).forEach(function(l) {
        tb.innerHTML += '<tr><td>' + l[0] + '</td><td>' + l[1] + '</td><td>' + l[2] + '</td><td>' + (l[3] || '') + '</td><td>' + (l[4] || '') + '</td></tr>';
      });
    }
  }, function(e) {
    console.error('Dashboard error: ' + e.message);
  });
}

function STOCK_showToggleActive(type, id, isActive, info) {
  STOCK_toggleTarget = { type: type, id: id, activate: !isActive };
  document.getElementById('toggle-title').textContent = isActive ? 'Deactivate ' + type : 'Activate ' + type;
  document.getElementById('toggle-info').innerHTML = info;
  document.getElementById('toggle-password').value = '';
  document.getElementById('toggle-error').style.display = 'none';
  STOCK_showModal('modal-toggle');
}

function STOCK_submitToggleActive() {
  var errEl = document.getElementById('toggle-error');
  var password = document.getElementById('toggle-password').value;
  errEl.style.display = 'none';
  if (!password) {
    errEl.textContent = 'Password is required.';
    errEl.style.display = 'block';
    return;
  }
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  var action = STOCK_toggleTarget.type === 'Product' ? 'toggleProductActive' : 'toggleInventoryActive';
  STOCK_run(action, [STOCK_toggleTarget.id, STOCK_toggleTarget.activate, password, ctx], function() {
    STOCK_closeModal('modal-toggle');
    if (STOCK_toggleTarget.type === 'Product') STOCK_refreshProducts();
    else STOCK_refreshInventory();
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}
// ═══ INVENTORY TABLE & BULK ADD ════════════════════════════════════════════
function STOCK_refreshInventory() {
  STOCK_tableLoading('inventory-table', STOCK_COLS.inventory);
  var pf = document.getElementById('inv-product-filter').value;
  var sf = document.getElementById('inv-status-filter').value;
  var io = document.getElementById('inv-include-oo').checked;
  var f  = { includeOutOfStock: io };
  if (pf) f.productId = pf;
  if (sf) f.status = sf;

  STOCK_run('getAllInventory', [f], function(items) {
    var tb = document.getElementById('inventory-table');
    tb.innerHTML = '';
    if (!items || items.length === 0) {
      tb.innerHTML = '<tr><td colspan="' + STOCK_COLS.inventory + '" class="empty-state">No inventory items found.</td></tr>';
      return;
    }
    items.forEach(function(item) {
      var sc = '';
      if      (item.status === 'IN_STOCK')     sc = 'badge-success';
      else if (item.status === 'LOW_STOCK')    sc = 'badge-warning';
      else if (item.status === 'OUT_OF_STOCK') sc = 'badge-danger';

      var invIsActive = item.isActive !== false;
      var rowClass = invIsActive ? '' : ' class="row-inactive"';
      var idDisplay = item.inventoryId + (invIsActive ? '' : ' <span class="badge badge-deactivated">DEACTIVATED</span>');

      var acts = invIsActive
        ? '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showEditInventory(\'' + item.inventoryId + '\',\'' + (item.size || '') + '\',\'' + (item.color || '') + '\',' + item.reorderPoint + ')">Edit</button> ' +
          '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showAdjustQuantity(\'' + item.inventoryId + '\',' + item.stockQuantity + ',' + item.reservedQuantity + ')">Adjust</button>'
        : '<button class="btn btn-outline btn-sm" disabled>Edit</button> ' +
          '<button class="btn btn-outline btn-sm" disabled>Adjust</button>';

      if (STOCK_isAdmin) {
        var invInfo = '<strong>' + item.inventoryId + '</strong><br>Product: ' + item.productId + ', Size: ' + (item.size || '—') + ', Color: ' + (item.color || '—');
        acts += ' <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showToggleActive(\'Inventory\',\'' + item.inventoryId + '\',' + invIsActive + ',\'' + invInfo.replace(/'/g, "\\'") + '\')">' + (invIsActive ? 'Deactivate' : 'Activate') + '</button>';
      }

      var delCell = STOCK_isDev
        ? '<td class="col-delete"><button class="btn btn-danger btn-sm" onclick="event.stopPropagation();STOCK_confirmDeleteInventory(\'' + item.inventoryId + '\',\'' + item.productId + '\',\'' + (item.size || '') + '\',\'' + (item.color || '') + '\',' + item.stockQuantity + ')">Delete</button></td>'
        : '<td></td>';

      tb.innerHTML +=
        '<tr' + rowClass + ' onclick="event.stopPropagation();STOCK_showEditInventory(\'' + item.inventoryId + '\',\'' + (item.size || '') + '\',\'' + (item.color || '') + '\',' + item.reorderPoint + ')" style="cursor:pointer">' +
        '<td>' + idDisplay + '</td>' +
        '<td>' + item.productId + '</td>' +
        '<td>' + (item.size || '—') + '</td>' +
        '<td>' + (item.color || '—') + '</td>' +
        '<td>' + item.stockQuantity + '</td>' +
        '<td>' + item.availableQuantity + '</td>' +
        '<td><span class="badge ' + sc + '">' + (item.status || '—') + '</span></td>' +
        '<td>' + acts + '</td>' +
        delCell +
        '</tr>';
    });
  }, function(e) {
    document.getElementById('inventory-table').innerHTML =
      '<tr><td colspan="' + STOCK_COLS.inventory + '" class="empty-state">Error loading inventory: ' + e.message + '</td></tr>';
  });
}

function STOCK_showAddInventory() {
  STOCK_pendingInventory = [];
  STOCK_editingInvIndex = -1;
  STOCK_clearInventoryForm();
  document.getElementById('inv-save-all').disabled = true;
  document.getElementById('inv-save-all').textContent = 'Save All (0)';
  document.getElementById('inv-pending-count').textContent = '0';
  document.getElementById('inv-pending-list').innerHTML = '';
  STOCK_run('getAllProducts', [true], function(prods) {
    var sel = document.getElementById('inv-add-product');
    sel.innerHTML = '<option value="">Select product...</option>';
    prods.forEach(function(p) {
      if (p.active) sel.innerHTML += '<option value="' + p.productId + '">' + p.productId + ' — ' + p.productName + '</option>';
    });
  });
  STOCK_showModal('modal-inventory');
}

function STOCK_clearInventoryForm() {
  document.getElementById('inv-add-product').value = '';
  document.getElementById('inv-add-size').value    = '';
  document.getElementById('inv-add-color').value   = '';
  document.getElementById('inv-add-qty').value     = 0;
  document.getElementById('inv-add-reorder').value = 5;
  document.getElementById('inv-add-to-list-btn').style.display = 'inline-block';
  document.getElementById('inv-update-item-btn').style.display = 'none';
  STOCK_editingInvIndex = -1;
}

function STOCK_addToInventoryList() {
  var pid   = document.getElementById('inv-add-product').value;
  var errEl = document.getElementById('inv-add-error');
  if (!pid) { errEl.textContent = 'Select a product.'; errEl.style.display = 'block'; return; }
  errEl.style.display = 'none';
  STOCK_pendingInventory.push({
    productId:     pid,
    size:          document.getElementById('inv-add-size').value,
    color:         document.getElementById('inv-add-color').value,
    stockQuantity: parseInt(document.getElementById('inv-add-qty').value, 10) || 0,
    reorderPoint:  parseInt(document.getElementById('inv-add-reorder').value, 10) || 0
  });
  STOCK_clearInventoryForm();
  STOCK_renderPendingInventory();
}
function STOCK_updateInventoryListItem() {
  if (STOCK_editingInvIndex < 0) return;
  var item = STOCK_pendingInventory[STOCK_editingInvIndex];
  item.productId     = document.getElementById('inv-add-product').value;
  item.size          = document.getElementById('inv-add-size').value;
  item.color         = document.getElementById('inv-add-color').value;
  item.stockQuantity = parseInt(document.getElementById('inv-add-qty').value, 10) || 0;
  item.reorderPoint  = parseInt(document.getElementById('inv-add-reorder').value, 10) || 0;
  STOCK_clearInventoryForm();
  STOCK_renderPendingInventory();
}

function STOCK_renderPendingInventory() {
  var list  = document.getElementById('inv-pending-list');
  list.innerHTML = '';
  var count = STOCK_pendingInventory.length;
  document.getElementById('inv-pending-count').textContent = count;
  var btn = document.getElementById('inv-save-all');
  btn.disabled = (count === 0);
  btn.textContent = 'Save All (' + count + ')';
  STOCK_pendingInventory.forEach(function(item, idx) {
    var div     = document.createElement('div');
    var summary = item.productId + ' — ' + (item.size || '—') + ' ' + (item.color || '—') + ' | Qty: ' + item.stockQuantity + ' | Reorder: ' + item.reorderPoint;
    div.className = 'pending-item';
    div.innerHTML =
      '<span class="summary" onclick="STOCK_editInventoryPending(' + idx + ')">' + summary + '</span>' +
      '<div class="item-actions">' +
      '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_editInventoryPending(' + idx + ')">Edit</button>' +
      '<button class="btn btn-danger btn-sm" onclick="event.stopPropagation();STOCK_deleteInventoryPending(' + idx + ')">×</button>' +
      '</div>';
    list.appendChild(div);
  });
}

function STOCK_editInventoryPending(idx) {
  var item = STOCK_pendingInventory[idx];
  document.getElementById('inv-add-product').value = item.productId;
  document.getElementById('inv-add-size').value    = item.size  || '';
  document.getElementById('inv-add-color').value   = item.color || '';
  document.getElementById('inv-add-qty').value     = item.stockQuantity;
  document.getElementById('inv-add-reorder').value = item.reorderPoint;
  document.getElementById('inv-add-to-list-btn').style.display = 'none';
  document.getElementById('inv-update-item-btn').style.display = 'inline-block';
  STOCK_editingInvIndex = idx;
}

function STOCK_deleteInventoryPending(idx) {
  STOCK_pendingInventory.splice(idx, 1);
  if (STOCK_editingInvIndex === idx) STOCK_clearInventoryForm();
  else if (STOCK_editingInvIndex > idx) STOCK_editingInvIndex--;
  STOCK_renderPendingInventory();
}

function STOCK_submitInventoryBatch() {
  if (STOCK_pendingInventory.length === 0) return;
  var errEl = document.getElementById('inv-add-error'), okEl = document.getElementById('inv-add-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  STOCK_run('createInventoryBatch', [STOCK_pendingInventory], function(ids) {
    okEl.textContent = '✅ Created ' + ids.length + ' items: ' + ids.join(', ');
    okEl.style.display = 'block';
    STOCK_pendingInventory = [];
    STOCK_refreshInventory();
    setTimeout(function() { STOCK_closeModal('modal-inventory'); }, 1500);
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_showEditInventory(id, size, color, reorder) {
  document.getElementById('edit-inv-id').value      = id;
  document.getElementById('edit-inv-size').value    = size    || '';
  document.getElementById('edit-inv-color').value   = color   || '';
  document.getElementById('edit-inv-reorder').value = reorder || 0;
  STOCK_showModal('modal-edit-inv');
}

function STOCK_submitEditInventory() {
  var errEl = document.getElementById('edit-inv-error'), okEl = document.getElementById('edit-inv-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  var ch = {
    size:         document.getElementById('edit-inv-size').value,
    color:        document.getElementById('edit-inv-color').value,
    reorderPoint: parseInt(document.getElementById('edit-inv-reorder').value, 10) || 0
  };
  STOCK_run('updateInventoryItem', [document.getElementById('edit-inv-id').value, ch], function() {
    okEl.textContent = '✅ Updated';
    okEl.style.display = 'block';
    STOCK_refreshInventory();
    setTimeout(function() { STOCK_closeModal('modal-edit-inv'); }, 1000);
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_showAdjustQuantity(id, stock, reserved) {
  document.getElementById('adjust-inv-id').value = id;
  document.getElementById('adjust-delta').value  = 0;
  document.getElementById('adjust-current-qty').textContent = 'Current stock: ' + stock + ' | Reserved: ' + reserved;
  document.getElementById('adjust-admin-user').value      = '';
  document.getElementById('adjust-admin-pass').value      = '';
  document.getElementById('adjust-error').style.display   = 'none';
  document.getElementById('adjust-success').style.display = 'none';
  document.getElementById('adjust-auth-section').style.display = STOCK_isAdmin ? 'none' : 'block';
  STOCK_showModal('modal-adjust-qty');
}

function STOCK_submitAdjustQuantity() {
  var errEl = document.getElementById('adjust-error'), okEl = document.getElementById('adjust-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  var id    = document.getElementById('adjust-inv-id').value;
  var delta = parseInt(document.getElementById('adjust-delta').value, 10) || 0;
  if (delta === 0) { errEl.textContent = 'Enter a non-zero value.'; errEl.style.display = 'block'; return; }

  if (STOCK_isAdmin) {
    STOCK_run('adjustQuantity', [id, delta, { username: STOCK_SESSION.username, role: STOCK_SESSION.role }], function(r) {
      okEl.textContent = '✅ Stock: ' + r.previousStockQuantity + ' → ' + r.newStockQuantity + ' (' + (delta > 0 ? '+' : '') + delta + ')';
      okEl.style.display = 'block';
      STOCK_refreshInventory();
    }, function(e) {
      errEl.textContent = e.message;
      errEl.style.display = 'block';
    });
  } else {
    var au = document.getElementById('adjust-admin-user').value.trim();
    var ap = document.getElementById('adjust-admin-pass').value;
    if (!au || !ap) { errEl.textContent = 'Enter admin credentials.'; errEl.style.display = 'block'; return; }
    STOCK_run('adjustWithAuth', [id, delta, au, ap], function(r) {
      okEl.textContent = '✅ Stock: ' + r.previousStockQuantity + ' → ' + r.newStockQuantity;
      okEl.style.display = 'block';
      document.getElementById('adjust-admin-user').value = '';
      document.getElementById('adjust-admin-pass').value = '';
      document.getElementById('adjust-delta').value = 0;
      STOCK_refreshInventory();
    }, function(e) {
      errEl.textContent = e.message;
      errEl.style.display = 'block';
      document.getElementById('adjust-admin-user').value = '';
      document.getElementById('adjust-admin-pass').value = '';
    });
  }
}

function STOCK_confirmDeleteInventory(id, productId, size, color, qty) {
  document.getElementById('delete-confirm-id').value   = id;
  document.getElementById('delete-confirm-type').value = 'inventory';
  document.getElementById('delete-confirm-info').innerHTML =
    '<strong>Item ID:</strong> '       + id            + '<br>' +
    '<strong>Product:</strong> '       + productId     + '<br>' +
    '<strong>Size:</strong> '          + (size || '—') + '<br>' +
    '<strong>Color:</strong> '         + (color || '—')+ '<br>' +
    '<strong>Current Stock:</strong> ' + qty;
  document.getElementById('delete-confirm-error').style.display = 'none';
  STOCK_showModal('modal-delete-confirm');
}
// ═══ PRODUCTS ══════════════════════════════════════════════════════════════
function STOCK_refreshProducts() {
  STOCK_tableLoading('products-table', STOCK_COLS.products);
  STOCK_run('getAllProducts', [true], function(products) {
    var tb = document.getElementById('products-table');
    tb.innerHTML = '';
    if (!products || products.length === 0) {
      tb.innerHTML = '<tr><td colspan="' + STOCK_COLS.products + '" class="empty-state">No products found.</td></tr>';
      return;
    }
    products.forEach(function(p) {
      var tl  = p.availabilityType === 'ST' ? 'Standard' : (p.availabilityType === 'LE' ? 'Limited Edition' : (p.availabilityType || '—'));
      var ne  = (p.productName || '').replace(/'/g, "\\'");
      var de  = (p.description || '').replace(/'/g, "\\'");
      var ce  = (p.category || '').replace(/'/g, "\\'");
      var ie  = (p.imageUrl || '').replace(/'/g, "\\'");
      var ge  = (p.groupName || '').replace(/'/g, "\\'");
      var sc  = p.active ? 'badge-success' : 'badge-danger';
      var stl = p.active ? 'Active' : 'Inactive';

      var acts = '';
      if (p.active) {
        acts = '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showEditProduct(\'' + p.productId + '\',\'' + ne + '\',\'' + de + '\',\'' + ce + '\',' + (p.price || 0) + ',\'' + ie + '\',\'' + (p.availabilityType || 'ST') + '\',\'' + ge + '\')">Edit</button>';
        if (STOCK_isAdmin) {
          acts += ' <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showToggleActive(\'Product\',\'' + p.productId + '\',true,\'<strong>' + ne + '</strong><br>Status: Active\')">Deactivate</button>';
        }
      } else {
        if (STOCK_isAdmin) {
          acts += ' <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showToggleActive(\'Product\',\'' + p.productId + '\',false,\'<strong>' + ne + '</strong><br>Status: Inactive\')">Activate</button>';
        } else {
          acts = '<span style="color:var(--text-muted);font-size:12px;">Inactive</span>';
        }
      }

      var delCell = STOCK_isDev
        ? '<td class="col-delete"><button class="btn btn-danger btn-sm" onclick="event.stopPropagation();STOCK_confirmDeleteProduct(\'' + p.productId + '\',\'' + ne + '\',\'' + ce + '\',' + (p.price || 0) + ')">Delete</button></td>'
        : '<td></td>';

      tb.innerHTML +=
        '<tr onclick="STOCK_showEditProduct(\'' + p.productId + '\',\'' + ne + '\',\'' + de + '\',\'' + ce + '\',' + (p.price || 0) + ',\'' + ie + '\',\'' + (p.availabilityType || 'ST') + '\',\'' + ge + '\')" style="cursor:pointer">' +
        '<td>' + p.productId + '</td>' +
        '<td>' + p.productName + '</td>' +
        '<td>' + (p.category || '—') + '</td>' +
        '<td>' + (p.price ? '$' + p.price : '—') + '</td>' +
        '<td>' + tl + '</td>' +
        '<td><span class="badge ' + sc + '">' + stl + '</span></td>' +
        '<td>' + acts + '</td>' +
        delCell +
        '</tr>';
    });
  }, function(e) {
    document.getElementById('products-table').innerHTML =
      '<tr><td colspan="' + STOCK_COLS.products + '" class="empty-state">Error loading products: ' + e.message + '</td></tr>';
  });
}

function STOCK_showAddProduct() {
  STOCK_pendingProducts = [];
  STOCK_editingProdIndex = -1;
  STOCK_clearProductForm();
  document.getElementById('prod-save-all').disabled = true;
  document.getElementById('prod-save-all').textContent = 'Save All (0)';
  document.getElementById('prod-pending-count').textContent = '0';
  document.getElementById('prod-pending-list').innerHTML = '';
  STOCK_showModal('modal-product');
}

function STOCK_clearProductForm() {
  document.getElementById('prod-add-name').value  = '';
  document.getElementById('prod-add-desc').value  = '';
  document.getElementById('prod-add-cat').value   = '';
  document.getElementById('prod-add-price').value = 0;
  document.getElementById('prod-add-image').value = '';
  document.getElementById('prod-add-type').value  = 'ST';
  document.getElementById('prod-add-color').value = '';
  document.getElementById('prod-add-group-sel').value = '';
  document.getElementById('prod-add-group-new').value = '';
  document.getElementById('prod-add-group-new').style.display = 'none';
  document.getElementById('prod-add-to-list-btn').style.display = 'inline-block';
  document.getElementById('prod-update-item-btn').style.display = 'none';
  STOCK_editingProdIndex = -1;
}

function STOCK_addToProductList() {
  var nm    = document.getElementById('prod-add-name').value.trim();
  var col   = document.getElementById('prod-add-color').value.trim();
  var errEl = document.getElementById('prod-add-error');
  if (!nm) { errEl.textContent = 'Product name is required.'; errEl.style.display = 'block'; return; }
  errEl.style.display = 'none';
  STOCK_pendingProducts.push({
    productName:      col ? nm + ' - ' + col : nm,
    description:      document.getElementById('prod-add-desc').value,
    category:         document.getElementById('prod-add-cat').value,
    price:            parseFloat(document.getElementById('prod-add-price').value) || 0,
    imageUrl:         document.getElementById('prod-add-image').value,
    availabilityType: document.getElementById('prod-add-type').value,
    color:            col,
    groupName:        STOCK_getGroupValue('prod')
  });
  STOCK_clearProductForm();
  STOCK_renderPendingProducts();
}
function STOCK_updateProductListItem() {
  if (STOCK_editingProdIndex < 0) return;
  var p = STOCK_pendingProducts[STOCK_editingProdIndex];
  var nm  = document.getElementById('prod-add-name').value.trim();
  var col = document.getElementById('prod-add-color').value.trim();
  p.productName      = col ? nm + ' - ' + col : nm;
  p.description      = document.getElementById('prod-add-desc').value;
  p.category         = document.getElementById('prod-add-cat').value;
  p.price            = parseFloat(document.getElementById('prod-add-price').value) || 0;
  p.imageUrl         = document.getElementById('prod-add-image').value;
  p.availabilityType = document.getElementById('prod-add-type').value;
  p.color            = col;
  p.groupName        = STOCK_getGroupValue('prod');
  STOCK_clearProductForm();
  STOCK_renderPendingProducts();
}

function STOCK_renderPendingProducts() {
  var list = document.getElementById('prod-pending-list');
  list.innerHTML = '';
  var c = STOCK_pendingProducts.length;
  document.getElementById('prod-pending-count').textContent = c;
  var btn = document.getElementById('prod-save-all');
  btn.disabled = (c === 0);
  btn.textContent = 'Save All (' + c + ')';
  STOCK_pendingProducts.forEach(function(p, idx) {
    var div     = document.createElement('div');
    var summary = p.productName + ' | ' + (p.category || '—') + ' | $' + (p.price || 0);
    div.className = 'pending-item';
    div.innerHTML =
      '<span class="summary" onclick="STOCK_editProductPending(' + idx + ')">' + summary + '</span>' +
      '<div class="item-actions">' +
      '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_editProductPending(' + idx + ')">Edit</button>' +
      '<button class="btn btn-danger btn-sm" onclick="event.stopPropagation();STOCK_deleteProductPending(' + idx + ')">×</button>' +
      '</div>';
    list.appendChild(div);
  });
}

function STOCK_editProductPending(idx) {
  var p = STOCK_pendingProducts[idx];
  var parts = (p.productName || '').split(' - ');
  document.getElementById('prod-add-name').value  = parts[0] || '';
  document.getElementById('prod-add-color').value = parts[1] || p.color || '';
  document.getElementById('prod-add-desc').value  = p.description;
  document.getElementById('prod-add-cat').value   = p.category;
  document.getElementById('prod-add-price').value = p.price;
  document.getElementById('prod-add-image').value = p.imageUrl;
  document.getElementById('prod-add-type').value  = p.availabilityType;
  document.getElementById('prod-add-to-list-btn').style.display = 'none';
  document.getElementById('prod-update-item-btn').style.display = 'inline-block';
  STOCK_editingProdIndex = idx;
}

function STOCK_deleteProductPending(idx) {
  STOCK_pendingProducts.splice(idx, 1);
  if (STOCK_editingProdIndex === idx) STOCK_clearProductForm();
  else if (STOCK_editingProdIndex > idx) STOCK_editingProdIndex--;
  STOCK_renderPendingProducts();
}

function STOCK_submitProductBatch() {
  if (STOCK_pendingProducts.length === 0) return;
  var errEl = document.getElementById('prod-add-error'), okEl = document.getElementById('prod-add-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  STOCK_run('createProductBatch', [STOCK_pendingProducts], function(ids) {
    okEl.textContent = '✅ Created ' + ids.length + ' products: ' + ids.join(', ');
    okEl.style.display = 'block';
    STOCK_pendingProducts = [];
    STOCK_refreshProducts();
    setTimeout(function() { STOCK_closeModal('modal-product'); }, 1500);
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_showEditProduct(id, name, desc, cat, price, image, type, groupName) {
  document.getElementById('edit-prod-id').value    = id;
  var parts = (name || '').split(' - ');
  document.getElementById('edit-prod-name').value  = parts[0] || '';
  document.getElementById('edit-prod-color').value = parts[1] || '';
  document.getElementById('edit-prod-desc').value  = desc  || '';
  document.getElementById('edit-prod-cat').value   = cat   || '';
  document.getElementById('edit-prod-price').value = price || 0;
  document.getElementById('edit-prod-image').value = image || '';
  document.getElementById('edit-prod-type').value  = type  || 'ST';
  var gs = document.getElementById('edit-prod-group-sel');
  if (gs) {
    gs.value = '';
    document.getElementById('edit-prod-group-new').style.display = 'none';
    if (groupName) {
      for (var i = 0; i < gs.options.length; i++) {
        if (gs.options[i].value === groupName) { gs.selectedIndex = i; break; }
      }
    }
  }
  STOCK_showModal('modal-edit-prod');
}

function STOCK_submitEditProduct() {
  var errEl = document.getElementById('edit-prod-error'), okEl = document.getElementById('edit-prod-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  var ch = {
    productName:      STOCK_buildProductName(),
    description:      document.getElementById('edit-prod-desc').value,
    category:         document.getElementById('edit-prod-cat').value,
    price:            parseFloat(document.getElementById('edit-prod-price').value) || 0,
    imageUrl:         document.getElementById('edit-prod-image').value,
    availabilityType: document.getElementById('edit-prod-type').value,
    groupName:        STOCK_getGroupValue('edit')
  };
  STOCK_run('updateProduct', [document.getElementById('edit-prod-id').value, ch, { username: STOCK_SESSION.username, role: STOCK_SESSION.role }], function() {
    okEl.textContent = '✅ Updated';
    okEl.style.display = 'block';
    STOCK_refreshProducts();
    setTimeout(function() { STOCK_closeModal('modal-edit-prod'); }, 1000);
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_confirmDeleteProduct(id, name, category, price) {
  document.getElementById('delete-confirm-id').value   = id;
  document.getElementById('delete-confirm-type').value = 'product';
  document.getElementById('delete-confirm-info').innerHTML =
    '<strong>Product ID:</strong> ' + id               + '<br>' +
    '<strong>Name:</strong> '       + name             + '<br>' +
    '<strong>Category:</strong> '   + (category || '—')+ '<br>' +
    '<strong>Price:</strong> '      + (price ? '$' + price : '—');
  document.getElementById('delete-confirm-error').style.display = 'none';
  STOCK_showModal('modal-delete-confirm');
}

function STOCK_submitDeleteConfirm() {
  var errEl    = document.getElementById('delete-confirm-error');
  var id       = document.getElementById('delete-confirm-id').value;
  var type     = document.getElementById('delete-confirm-type').value;
  var password = document.getElementById('delete-confirm-password').value;
  errEl.style.display = 'none';
  if (!password) {
    errEl.textContent = 'Password is required to confirm deletion.';
    errEl.style.display = 'block';
    return;
  }
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  var action = type === 'inventory' ? 'deleteInventoryWithAuth' : 'deleteProductWithAuth';
  STOCK_run(action, [id, password, ctx], function() {
    STOCK_closeModal('modal-delete-confirm');
    if (type === 'inventory') STOCK_refreshInventory();
    else STOCK_refreshProducts();
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_onGroupSelect(prefix) {
  var sel = document.getElementById(prefix + '-prod-group-sel');
  var inp = document.getElementById(prefix + '-prod-group-new');
  if (sel.value === '__new__') {
    inp.style.display = '';
    inp.value = '';
    inp.focus();
  } else {
    inp.style.display = 'none';
  }
}

function STOCK_buildProductName() {
  var n = document.getElementById('edit-prod-name').value.trim();
  var c = document.getElementById('edit-prod-color').value.trim();
  return c ? n + ' - ' + c : n;
}

function STOCK_getGroupValue(prefix) {
  var sel = document.getElementById(prefix + '-prod-group-sel');
  var inp = document.getElementById(prefix + '-prod-group-new');
  return sel.value === '__new__' ? inp.value : sel.value;
}

function STOCK_populateGroupDropdowns() {
  STOCK_run('getAllProducts', [true], function(products) {
    var groups = {};
    products.forEach(function(p) { if (p.groupName) groups[p.groupName] = true; });
    var opts = Object.keys(groups).sort().map(function(g) {
      return '<option value="' + g + '">' + g + '</option>';
    }).join('');
    var addSel  = document.getElementById('prod-add-group-sel');
    var editSel = document.getElementById('edit-prod-group-sel');
    if (addSel)  addSel.innerHTML  = '<option value="">Select group…</option>' + opts + '<option value="__new__">+ Add new group</option>';
    if (editSel) editSel.innerHTML = '<option value="">Select group…</option>' + opts + '<option value="__new__">+ Add new group</option>';
  });
}

function STOCK_loadProductColors() {
  STOCK_run('getDistinctColors', [], function(colors) {
    var list = document.getElementById('prod-color-list');
    list.innerHTML = (colors || []).map(function(c) { return '<option value="' + c + '">'; }).join('');
  });
}

// ═══ DIRECT GITHUB IMAGE UPLOAD (NAMED BY PRODUCT ID) & BATCH ACTIONS ══════

function STOCK_handleProductFileUpload(input, mode) {
  var file = input.files[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) {
    alert('Image must be under 4 MB.');
    input.value = '';
    return;
  }

  var urlInputId = mode === 'edit' ? 'edit-prod-image' : 'prod-add-image';
  var urlInput   = document.getElementById(urlInputId);
  var productId  = mode === 'edit'
    ? document.getElementById('edit-prod-id').value.trim()
    : '';

  // For Add Product, predict the next BLC ID from the current products table so it uploads as BLC027.jpg
  if (!productId) {
    var rows = document.querySelectorAll('#products-table tr');
    var maxNum = 0;
    rows.forEach(function(r) {
      var cell = r.querySelector('td');
      var m = cell ? cell.textContent.trim().match(/^BLC(\d+)$/i) : null;
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });
    productId = 'BLC' + ('000' + (maxNum + 1 + STOCK_pendingProducts.length)).slice(-3);
  }

  urlInput.value = 'Uploading ' + productId + '…';
  urlInput.disabled = true;

  var reader = new FileReader();
  reader.onload = function(e) {
    var base64 = e.target.result.split(',')[1];
    STOCK_run('uploadProductImage', [base64, file.name, productId],
      function(r) {
        urlInput.disabled = false;
        urlInput.value = r.url;
      },
      function(err) {
        urlInput.disabled = false;
        urlInput.value = '';
        alert('Upload failed: ' + err.message);
      }
    );
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function STOCK_toggleBatchMenu(e) {
  e.stopPropagation();
  var menu = document.getElementById('prod-batch-menu');
  if (menu) menu.classList.toggle('open');
}

document.addEventListener('click', function() {
  var menu = document.getElementById('prod-batch-menu');
  if (menu) menu.classList.remove('open');
});

function STOCK_openBatchModal(actionType) {
  var menu = document.getElementById('prod-batch-menu');
  if (menu) menu.classList.remove('open');

  var titles = {
    activate:   '✅ Batch Activate Products',
    deactivate: '⏸️ Batch Deactivate Products',
    delete:     '🗑️ Batch Delete Products'
  };
  document.getElementById('batch-modal-title').textContent = titles[actionType] || 'Batch Action';
  document.getElementById('batch-action-type').value = actionType;
  document.getElementById('batch-select-all').checked = false;
  document.getElementById('batch-selected-count').textContent = '0 selected';
  document.getElementById('batch-confirm-password').value = '';
  document.getElementById('batch-modal-error').style.display = 'none';
  document.getElementById('batch-modal-success').style.display = 'none';

  var submitBtn = document.getElementById('batch-submit-btn');
  submitBtn.className = actionType === 'delete' ? 'btn btn-danger-solid' : 'btn btn-primary';
  submitBtn.textContent = actionType === 'delete' ? 'Delete Selected' : 'Confirm';

  var listEl = document.getElementById('batch-items-list');
  listEl.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">Loading products…</div>';
  STOCK_showModal('modal-batch-products');

  STOCK_run('getAllProducts', [true], function(products) {
    if (!products || !products.length) {
      listEl.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">No products found.</div>';
      return;
    }
    listEl.innerHTML = products.map(function(p) {
      var badge = p.active
        ? '<span class="badge badge-success" style="margin-left:auto;">Active</span>'
        : '<span class="badge badge-danger" style="margin-left:auto;">Inactive</span>';
      return '<label class="batch-check-row">' +
        '<input type="checkbox" class="batch-prod-chk" value="' + p.productId + '" onchange="STOCK_updateBatchCount()">' +
        '<strong>' + p.productId + '</strong>' +
        '<span>' + p.productName + '</span>' +
        badge +
      '</label>';
    }).join('');
  });
}

function STOCK_toggleAllBatch(checked) {
  document.querySelectorAll('.batch-prod-chk').forEach(function(cb) { cb.checked = checked; });
  STOCK_updateBatchCount();
}

function STOCK_updateBatchCount() {
  var count = document.querySelectorAll('.batch-prod-chk:checked').length;
  document.getElementById('batch-selected-count').textContent = count + ' selected';
}

function STOCK_submitBatchProductAction() {
  var actionType = document.getElementById('batch-action-type').value;
  var password   = document.getElementById('batch-confirm-password').value;
  var errEl      = document.getElementById('batch-modal-error');
  var okEl       = document.getElementById('batch-modal-success');
  errEl.style.display = 'none';
  okEl.style.display  = 'none';

  var ids = Array.from(document.querySelectorAll('.batch-prod-chk:checked')).map(function(cb) { return cb.value; });
  if (!ids.length) { errEl.textContent = 'Select at least one product.'; errEl.style.display = 'block'; return; }
  if (!password)   { errEl.textContent = 'Password is required to confirm.'; errEl.style.display = 'block'; return; }

  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  STOCK_run('batchProductAction', [actionType, ids, password, ctx],
    function(count) {
      okEl.textContent = '✅ Updated ' + count + ' product(s).';
      okEl.style.display = 'block';
      STOCK_refreshProducts();
      setTimeout(function() { STOCK_closeModal('modal-batch-products'); }, 1200);
    },
    function(e) {
      errEl.textContent = e.message;
      errEl.style.display = 'block';
    }
  );
}

// ═══ USERS MANAGEMENT ══════════════════════════════════════════════════════
function STOCK_refreshUsers() {
  var r = document.getElementById('user-role-filter').value;
  var s = document.getElementById('user-status-filter').value;
  var f = {};
  if (r) f.role = r;
  if (s) f.status = s;

  STOCK_tableLoading('users-table', STOCK_COLS.users);
  STOCK_run('getAllUsers', [f], function(users) {
    var tb = document.getElementById('users-table');
    tb.innerHTML = '';
    if (!users || users.length === 0) {
      tb.innerHTML = '<tr><td colspan="' + STOCK_COLS.users + '" class="empty-state">No users found.</td></tr>';
      return;
    }
    users.forEach(function(u) {
      if (!STOCK_isDev && u.role === 'Developer') return;
      var sc = u.status === 'Active' ? 'badge-success' : 'badge-danger';
      tb.innerHTML +=
        '<tr onclick="STOCK_showEditUser(\'' + u.userId + '\')" style="cursor:pointer">' +
        '<td>' + u.userId + '</td>' +
        '<td>' + u.username + '</td>' +
        '<td>' + (u.fullName || '—') + '</td>' +
        '<td><span class="badge badge-accent">' + u.role + '</span></td>' +
        '<td><span class="badge ' + sc + '">' + u.status + '</span></td>' +
        '<td>' + (u.lastLogin ? u.lastLogin.split('T')[0] : '—') + '</td>' +
        '<td>' + (u.status === 'Active'
          ? '<button class="btn btn-danger btn-sm" onclick="event.stopPropagation();STOCK_deactivateUser(\'' + u.userId + '\')">Deactivate</button>'
          : '<button class="btn btn-success btn-sm" onclick="event.stopPropagation();STOCK_activateUser(\'' + u.userId + '\')">Activate</button>') + '</td>' +
        '<td><button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showEditUser(\'' + u.userId + '\')">Edit</button></td>' +
        '<td>' + (STOCK_isAdmin ? '<button class="btn btn-outline btn-sm" onclick="event.stopPropagation();STOCK_showResetPassword(\'' + u.userId + '\')">Reset PW</button>' : '') + '</td>' +
        '</tr>';
    });
  }, function(e) {
    console.error('Users error: ' + e.message);
  });
}

function STOCK_showAddUser() {
  STOCK_showModal('modal-user');
}

function STOCK_submitUser() {
  var errEl = document.getElementById('user-add-error'), okEl = document.getElementById('user-add-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  var payload = {
    username: document.getElementById('user-add-username').value,
    password: document.getElementById('user-add-password').value,
    fullName: document.getElementById('user-add-fullname').value,
    role:     document.getElementById('user-add-role').value
  };
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  STOCK_run('createUser', [payload, ctx], function(id) {
    okEl.textContent = '✅ Created: ' + id;
    okEl.style.display = 'block';
    STOCK_refreshUsers();
    setTimeout(function() { STOCK_closeModal('modal-user'); }, 2000);
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_showEditUser(userId) {
  STOCK_run('getAllUsers', [{}], function(users) {
    var u = users.find(function(x) { return x.userId === userId; });
    if (!u) { alert('User not found.'); return; }
    document.getElementById('edit-user-id').value       = u.userId;
    var unameField = document.getElementById('edit-user-username');
    unameField.value = u.username;
    if (STOCK_isDev) { unameField.removeAttribute('readonly'); unameField.removeAttribute('disabled'); }
    else { unameField.setAttribute('readonly', ''); unameField.setAttribute('disabled', ''); }
    document.getElementById('edit-user-fullname').value = u.fullName || '';
    document.getElementById('edit-user-role').value     = u.role;
    var devOpt = document.querySelector('#edit-user-role option[value="Developer"]');
    if (devOpt) devOpt.style.display = STOCK_isDev ? '' : 'none';
    STOCK_showModal('modal-edit-user');
  }, function(e) {
    alert('Error loading user: ' + e.message);
  });
}

function STOCK_saveUserEdit() {
  var errEl   = document.getElementById('edit-user-error');
  errEl.style.display = 'none';
  var userId  = document.getElementById('edit-user-id').value;
  var changes = {
    fullName: document.getElementById('edit-user-fullname').value,
    role:     document.getElementById('edit-user-role').value
  };
  if (STOCK_isDev) {
    changes.username = document.getElementById('edit-user-username').value;
  }
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  STOCK_run('updateUser', [userId, changes, ctx], function() {
    STOCK_closeModal('modal-edit-user');
    STOCK_refreshUsers();
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

function STOCK_activateUser(userId) {
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  STOCK_run('activateUser', [userId, ctx], function() {
    STOCK_refreshUsers();
  }, function(e) {
    alert('Error activating user: ' + e.message);
  });
}

function STOCK_deactivateUser(id) {
  if (!confirm('Deactivate user ' + id + '?')) return;
  var ctx = { username: STOCK_SESSION.username, role: STOCK_SESSION.role };
  STOCK_run('deactivateUser', [id, ctx], function() {
    STOCK_refreshUsers();
  });
}

function STOCK_showResetPassword(userId) {
  STOCK_run('getAllUsers', [{ status: 'Active' }], function(users) {
    var sel = document.getElementById('reset-pwd-user');
    sel.innerHTML = '';
    users.forEach(function(u) {
      sel.innerHTML += '<option value="' + u.userId + '">' + u.username + ' (' + u.role + ')</option>';
    });
    if (userId) sel.value = userId;
  });
  STOCK_showModal('modal-reset-pwd');
}

function STOCK_submitResetPassword() {
  var errEl = document.getElementById('reset-pwd-error'), okEl = document.getElementById('reset-pwd-success');
  errEl.style.display = 'none';
  okEl.style.display = 'none';
  var uid = document.getElementById('reset-pwd-user').value;
  if (!uid) { errEl.textContent = 'Select a user.'; errEl.style.display = 'block'; return; }
  STOCK_run('resetPassword', [uid, STOCK_SESSION.username], function(r) {
    okEl.textContent = '✅ Reset to: ' + r.newPassword;
    okEl.style.display = 'block';
  }, function(e) {
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  });
}

// ═══ ACTIVITY LOG ══════════════════════════════════════════════════════════
function STOCK_refreshLogs() {
  var role = STOCK_SESSION ? STOCK_SESSION.role : '';
  STOCK_tableLoading('logs-table', STOCK_COLS.logs);
  STOCK_run('getRecentLogs', [100, { role: role }], function(logs) {
    if (role === 'Admin') {
      logs = (logs || []).filter(function(l) { return String(l.role || '').trim() !== 'Developer'; });
    }
    var tb = document.getElementById('logs-table');
    tb.innerHTML = '';
    if (!logs || logs.length === 0) {
      tb.innerHTML = '<tr><td colspan="' + STOCK_COLS.logs + '" class="empty-state">No activity recorded.</td></tr>';
      return;
    }
    logs.forEach(function(l) {
      tb.innerHTML +=
        '<tr>' +
        '<td>' + (l.timestamp   || '') + '</td>' +
        '<td>' + (l.username    || '') + '</td>' +
        '<td>' + (l.role        || '') + '</td>' +
        '<td>' + (l.action      || '') + '</td>' +
        '<td>' + (l.module      || '') + '</td>' +
        '<td>' + (l.recordId    || '') + '</td>' +
        '<td>' + (l.description || '') + '</td>' +
        '</tr>';
    });
  }, function(e) {
    document.getElementById('logs-table').innerHTML =
      '<tr><td colspan="' + STOCK_COLS.logs + '" class="empty-state">Error loading logs: ' + e.message + '</td></tr>';
  });
}
// ═══ REPORTS ═══════════════════════════════════════════════════════════════
function STOCK_loadReports() {
  STOCK_run('getReportData', [], function(d) {
    document.getElementById('reports-stats').innerHTML =
      '<div class="stat-card"><div class="label">Total Inventory Value</div><div class="value accent">$' + (d.totalValue || '0') + '</div></div>' +
      '<div class="stat-card"><div class="label">Products</div><div class="value">' + (d.totalProducts || 0) + '</div></div>' +
      '<div class="stat-card"><div class="label">Active Users</div><div class="value success">' + (d.activeUsers || 0) + '</div></div>' +
      '<div class="stat-card"><div class="label">Today\'s Activity</div><div class="value">' + (d.todayActivity || 0) + '</div></div>';
  });
}

function STOCK_generateReportClick(type) {
  var re = document.getElementById('report-result');
  var m  = document.getElementById('report-message');
  var l  = document.getElementById('report-link');
  re.style.display = 'block';
  m.textContent = '⏳ Generating...';
  l.style.display = 'none';

  STOCK_run('generateReport', [type], function(r) {
    if (r.success) {
      m.textContent = '✅ "' + r.sheetName + '" — ' + r.rowCount + ' rows.';
      l.href = r.url;
      l.style.display = 'block';
    } else {
      m.textContent = '❌ ' + (r.error || 'Error');
    }
  }, function(e) {
    m.textContent = '❌ ' + e.message;
  });
}

// ═══ PRODUCT IMAGE MANAGER (PIM) ═══════════════════════════════════════════
function STOCK_showPIM() {
  STOCK_run('getAllProducts', [true], function(products) {
    var sel = document.getElementById('pim-product-sel');
    sel.innerHTML = '<option value="">Select product…</option>';
    products.forEach(function(p) {
      if (p.active) sel.innerHTML += '<option value="' + p.productId + '">' + p.productId + ' — ' + p.productName + '</option>';
    });
    document.getElementById('pim-list').innerHTML = '<div class="empty-state">Select a product to view images.</div>';
    STOCK_showModal('modal-pim');
  });
}

function STOCK_pimLoadImages() {
  var pid = document.getElementById('pim-product-sel').value;
  if (!pid) {
    document.getElementById('pim-list').innerHTML = '<div class="empty-state">Select a product to view images.</div>';
    return;
  }
  STOCK_run('getProductImages', [pid], function(images) {
    var html = '';
    if (!images || images.length === 0) {
      html = '<div class="empty-state">No images for this product.</div>';
    } else {
      html = '<table style="width:100%;"><thead><tr><th>Label</th><th>Color</th><th>URL</th><th>Sort</th><th>Active</th><th></th></tr></thead><tbody>';
      images.forEach(function(img) {
        var activeClass = img.active ? 'badge-success' : 'badge-danger';
        var activeLabel = img.active ? 'ON' : 'OFF';
        html += '<tr>' +
          '<td>' + img.label + '</td>' +
          '<td>' + (img.color || '—') + '</td>' +
          '<td style="max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + img.url + '</td>' +
          '<td>' + img.sortOrder + '</td>' +
          '<td><span class="badge ' + activeClass + '" style="cursor:pointer" onclick="STOCK_pimToggleActive(\'' + img.id + '\',' + !img.active + ')">' + activeLabel + '</span></td>' +
          '<td><button class="btn btn-danger btn-sm" onclick="STOCK_pimDeleteImage(\'' + img.id + '\')">×</button></td>' +
          '</tr>';
      });
      html += '</tbody></table>';
    }
    document.getElementById('pim-list').innerHTML = html;
  });
}

function STOCK_pimHandleFile(input) {
  var file = input.files[0];
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) {
    alert('Image must be under 3 MB.');
    input.value = '';
    return;
  }
  var reader = new FileReader();
  reader.onload = function(e) {
    var base64 = e.target.result.split(',')[1];
    STOCK_run('uploadProductImage', [base64, file.name], function(r) {
      document.getElementById('pim-add-url').value = r.url;
    }, function(err) {
      alert('Upload failed: ' + err.message);
    });
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function STOCK_pimAddImage() {
  var pid   = document.getElementById('pim-product-sel').value;
  var label = document.getElementById('pim-add-label').value;
  var color = document.getElementById('pim-add-color').value.trim();
  var url   = document.getElementById('pim-add-url').value.trim();
  var sort  = parseInt(document.getElementById('pim-add-sort').value, 10) || 0;
  if (!pid) { alert('Select a product first.'); return; }
  if (!url) { alert('Image URL is required.'); return; }

  STOCK_run('createProductImage', [pid, color, label, url, sort], function() {
    document.getElementById('pim-add-url').value = '';
    STOCK_pimLoadImages();
  });
}

function STOCK_pimToggleActive(imageId, active) {
  STOCK_run('toggleProductImageActive', [imageId, active], function() {
    STOCK_pimLoadImages();
  });
}

function STOCK_pimDeleteImage(imageId) {
  if (!confirm('Permanently delete this image?')) return;
  STOCK_run('deleteProductImage', [imageId], function() {
    STOCK_pimLoadImages();
  });
}

// ═══ KEYBOARD SHORTCUT & SESSION RESTORE ON LOAD ═══════════════════════════
document.addEventListener('keydown', function(e) {
  if (e.key === 'Enter' && document.getElementById('login-page').style.display !== 'none') {
    STOCK_login();
  }
});

document.addEventListener('DOMContentLoaded', function() {
  var token = localStorage.getItem('STOCK_token');
  if (!token) return;

  var btn    = document.getElementById('login-btn');
  var btnTxt = document.getElementById('login-btn-text');
  var spnr   = document.getElementById('login-spinner');
  btn.disabled = true;
  btnTxt.style.display = 'none';
  spnr.style.display = 'inline-block';

  STOCK_apiCall('restoreSession', [token])
    .then(function(result) {
      btn.disabled = false;
      btnTxt.style.display = '';
      spnr.style.display = 'none';
      if (!result) {
        localStorage.removeItem('STOCK_token');
        return;
      }
      STOCK_SESSION = result;
      STOCK_isAdmin = (result.role === 'Developer' || result.role === 'Admin');
      STOCK_isDev   = (result.role === 'Developer');
      STOCK_showApp();
    })
    .catch(function() {
      btn.disabled = false;
      btnTxt.style.display = '';
      spnr.style.display = 'none';
      localStorage.removeItem('STOCK_token');
    });
});
// ═══════════════════════════════════════════════════════════════════════════
// BAD LINGO MANAGEMENT MODULE (Merged Frontend — Part 1 of 2)
// ═══════════════════════════════════════════════════════════════════════════

function MNG_loadSubView(view, btn) {
  document.querySelectorAll('.mng-tab').forEach(function(b) {
    b.classList.remove('btn-primary');
    b.classList.add('btn-outline');
  });
  if (btn) {
    btn.classList.remove('btn-outline');
    btn.classList.add('btn-primary');
  }

  var map = {
    overview:   MNG_renderOverview,
    pl:         MNG_renderPL,
    campaign:   MNG_renderCampaign,
    reademails: MNG_renderReadEmails,
    restock:    MNG_renderRestock,
    payment:    MNG_renderPayment,
    unpaid:     MNG_renderUnpaid,
    loyalty:    MNG_renderLoyalty,
    savereport: MNG_renderSaveReport
  };
  if (map[view]) map[view]();
}

function MNG_renderOverview() {
  var box = document.getElementById('mng-content');
  box.innerHTML = '<div class="stat-card" style="text-align:center;"><div class="table-spinner" style="margin:0 auto;"></div></div>';
  STOCK_run('mngGetFullDashboard', [], function(d) {
    box.innerHTML =
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="label">Revenue (' + d.month + ')</div><div class="value success">$' + Number(d.revenue || 0).toFixed(2) + '</div></div>' +
        '<div class="stat-card"><div class="label">Costs (' + d.month + ')</div><div class="value warning">$' + Number(d.costs || 0).toFixed(2) + '</div></div>' +
        '<div class="stat-card"><div class="label">Profit (' + d.month + ')</div><div class="value accent">$' + Number(d.profit || 0).toFixed(2) + '</div></div>' +
        '<div class="stat-card"><div class="label">Unpaid Orders</div><div class="value danger">' + (d.unpaidOrders || 0) + '</div></div>' +
      '</div>' +
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="label">Total Customers</div><div class="value">' + (d.totalCustomers || 0) + '</div></div>' +
        '<div class="stat-card"><div class="label">Emails Sent</div><div class="value">' + (d.emailStats.totalSent || 0) + '</div></div>' +
        '<div class="stat-card"><div class="label">Active / Used Codes</div><div class="value">' + (d.codes.active || 0) + ' / ' + (d.codes.used || 0) + '</div></div>' +
        '<div class="stat-card"><div class="label">Loyalty Points Out</div><div class="value accent">' + (d.codes.totalPointsOut || 0) + '</div></div>' +
      '</div>';
  }, function(e) {
    box.innerHTML = '<div class="stat-card" style="color:var(--danger);">Error: ' + e.message + '</div>';
  });
}

function MNG_renderPL() {
  var box = document.getElementById('mng-content');
  box.innerHTML = '<div class="stat-card" style="text-align:center;"><div class="table-spinner" style="margin:0 auto;"></div></div>';
  STOCK_run('mngShowPL', [], function(text) {
    box.innerHTML = '<div class="stat-card"><pre id="mng-pl-pre" style="white-space:pre-wrap;font-family:monospace;font-size:13px;line-height:1.6;"></pre></div>';
    document.getElementById('mng-pl-pre').textContent = text;
  }, function(e) {
    box.innerHTML = '<div class="stat-card" style="color:var(--danger);">Error: ' + e.message + '</div>';
  });
}

function MNG_renderCampaign() {
  var box = document.getElementById('mng-content');
  box.innerHTML =
    '<div class="stat-card" style="max-width:560px;">' +
      '<h3 style="margin-bottom:12px;">Send Email Campaign</h3>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:12px;">' +
        '<input id="mng-tpl-id" placeholder="Template ID (e.g. TPL-001)" style="flex:1;">' +
        '<button class="btn btn-primary" onclick="MNG_submitCampaign()">Send to All Customers</button>' +
      '</div>' +
      '<div id="mng-tpl-list" style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Loading templates…</div>' +
      '<pre id="mng-out" style="white-space:pre-wrap;font-size:13px;color:var(--text-primary);"></pre>' +
    '</div>';

  STOCK_run('mngGetActiveTemplates', [], function(tpls) {
    var listEl = document.getElementById('mng-tpl-list');
    if (!tpls || tpls.length === 0) {
      listEl.textContent = 'No active templates found.';
      return;
    }
    listEl.innerHTML = '<strong>Available templates:</strong><br>' +
      tpls.map(function(t) { return '• <b>' + t.TemplateID + '</b> — ' + t.TemplateName; }).join('<br>');
  });
}

function MNG_submitCampaign() {
  var id = document.getElementById('mng-tpl-id').value.trim();
  var out = document.getElementById('mng-out');
  if (!id) { out.textContent = 'Enter a Template ID.'; return; }
  if (!confirm('Send campaign "' + id + '" to all customers?')) return;
  out.textContent = 'Sending...';
  STOCK_run('mngSendCampaign', [id], function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}

function MNG_renderReadEmails() {
  var box = document.getElementById('mng-content');
  box.innerHTML = '<div class="stat-card" style="text-align:center;"><div class="table-spinner" style="margin:0 auto;"></div></div>';
  STOCK_run('mngReadEmails', [], function(text) {
    box.innerHTML = '<div class="stat-card"><pre id="mng-emails-pre" style="white-space:pre-wrap;font-family:monospace;font-size:13px;line-height:1.6;"></pre></div>';
    document.getElementById('mng-emails-pre').textContent = text;
  }, function(e) {
    box.innerHTML = '<div class="stat-card" style="color:var(--danger);">Error: ' + e.message + '</div>';
  });
}
// ═══ MANAGEMENT MODULE (Merged Frontend — Part 2 of 2) ═════════════════════

function MNG_renderRestock() {
  var box = document.getElementById('mng-content');
  box.innerHTML =
    '<div class="stat-card" style="max-width:640px;">' +
      '<h3 style="margin-bottom:12px;">Log Restock Order</h3>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:8px;">' +
        '<input id="mng-rs-pid" placeholder="Product ID (e.g. BLC001)" style="flex:1;">' +
        '<input id="mng-rs-name" placeholder="Product Name" style="flex:1;">' +
      '</div>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:8px;">' +
        '<input id="mng-rs-size" placeholder="Size" style="flex:1;">' +
        '<input id="mng-rs-color" placeholder="Color" style="flex:1;">' +
      '</div>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:8px;">' +
        '<input id="mng-rs-qty" type="number" placeholder="Quantity" style="flex:1;">' +
        '<input id="mng-rs-cost" type="number" step="0.01" placeholder="Unit Cost ($)" style="flex:1;">' +
      '</div>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:12px;">' +
        '<input id="mng-rs-sup" placeholder="Supplier" style="flex:1;">' +
        '<input id="mng-rs-notes" placeholder="Notes" style="flex:1;">' +
      '</div>' +
      '<button class="btn btn-primary" onclick="MNG_submitRestock()">Log Restock</button>' +
      '<pre id="mng-out" style="white-space:pre-wrap;font-size:13px;margin-top:12px;"></pre>' +
    '</div>';
}

function MNG_submitRestock() {
  var out = document.getElementById('mng-out');
  var args = ['mng-rs-pid', 'mng-rs-name', 'mng-rs-size', 'mng-rs-color', 'mng-rs-qty', 'mng-rs-cost', 'mng-rs-sup', 'mng-rs-notes']
    .map(function(id) { return document.getElementById(id).value.trim(); });
  out.textContent = 'Logging...';
  STOCK_run('mngLogRestock', args, function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}

function MNG_renderPayment() {
  var box = document.getElementById('mng-content');
  box.innerHTML =
    '<div class="stat-card" style="max-width:560px;">' +
      '<h3 style="margin-bottom:12px;">Log Payment Received</h3>' +
      '<div class="filter-bar" style="padding:0;margin-bottom:12px;">' +
        '<input id="mng-pay-oid" placeholder="Order ID" style="flex:1;">' +
        '<input id="mng-pay-method" placeholder="Method (Cash, Transfer, etc.)" style="flex:1;">' +
        '<button class="btn btn-primary" onclick="MNG_submitPayment()">Log Payment</button>' +
      '</div>' +
      '<pre id="mng-out" style="white-space:pre-wrap;font-size:13px;"></pre>' +
    '</div>';
}

function MNG_submitPayment() {
  var out = document.getElementById('mng-out');
  var oid = document.getElementById('mng-pay-oid').value.trim();
  var method = document.getElementById('mng-pay-method').value.trim();
  out.textContent = 'Logging...';
  STOCK_run('mngLogPayment', [oid, method], function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}

function MNG_renderUnpaid() {
  var box = document.getElementById('mng-content');
  box.innerHTML = '<div class="stat-card" style="text-align:center;"><div class="table-spinner" style="margin:0 auto;"></div></div>';
  STOCK_run('mngGetUnpaidOrders', [], function(orders) {
    if (!orders || orders.length === 0) {
      box.innerHTML = '<div class="stat-card">✅ All orders are paid!</div>';
      return;
    }
    var rows = orders.map(function(o) {
      return '<tr><td><strong>' + (o.OrderID || '') + '</strong></td><td>' + (o.CustomerName || '—') + '</td><td>$' + (o.OrderTotal || '0') + '</td><td><span class="badge badge-warning">' + (o.PaymentStatus || 'Unpaid') + '</span></td></tr>';
    }).join('');
    box.innerHTML =
      '<div class="table-container">' +
        '<div class="table-header"><h3>Unpaid Orders (' + orders.length + ')</h3></div>' +
        '<table><thead><tr><th>Order ID</th><th>Customer</th><th>Total</th><th>Payment Status</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>';
  }, function(e) {
    box.innerHTML = '<div class="stat-card" style="color:var(--danger);">Error: ' + e.message + '</div>';
  });
}

function MNG_renderLoyalty() {
  var box = document.getElementById('mng-content');
  box.innerHTML =
    '<div class="stat-grid">' +
      '<div class="stat-card">' +
        '<h3 style="margin-bottom:12px;">🔍 Check Loyalty Code</h3>' +
        '<div class="filter-bar" style="padding:0;margin-bottom:12px;">' +
          '<input id="mng-chk-code" placeholder="e.g. LOYALTY-050" style="flex:1;">' +
          '<button class="btn btn-primary" onclick="MNG_submitCheckCode()">Check</button>' +
        '</div>' +
        '<pre id="mng-chk-out" style="white-space:pre-wrap;font-size:13px;"></pre>' +
      '</div>' +
      '<div class="stat-card">' +
        '<h3 style="margin-bottom:12px;">🎫 Issue Loyalty Code</h3>' +
        '<div class="filter-bar" style="padding:0;margin-bottom:12px;">' +
          '<input id="mng-iss-code" placeholder="Code" style="flex:1;">' +
          '<input id="mng-iss-pts" type="number" placeholder="Points" style="width:110px;">' +
          '<button class="btn btn-primary" onclick="MNG_submitIssueCode()">Issue</button>' +
        '</div>' +
        '<pre id="mng-iss-out" style="white-space:pre-wrap;font-size:13px;"></pre>' +
      '</div>' +
    '</div>';
}

function MNG_submitCheckCode() {
  var out = document.getElementById('mng-chk-out');
  var code = document.getElementById('mng-chk-code').value.trim();
  out.textContent = 'Checking...';
  STOCK_run('mngCheckCode', [code], function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}

function MNG_submitIssueCode() {
  var out = document.getElementById('mng-iss-out');
  var code = document.getElementById('mng-iss-code').value.trim();
  var pts = document.getElementById('mng-iss-pts').value;
  out.textContent = 'Issuing...';
  STOCK_run('mngIssueCode', [code, pts], function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}

function MNG_renderSaveReport() {
  var box = document.getElementById('mng-content');
  box.innerHTML =
    '<div class="stat-card" style="max-width:520px;">' +
      '<h3 style="margin-bottom:8px;">Save Monthly Report</h3>' +
      '<p style="color:var(--text-secondary);font-size:13px;margin-bottom:14px;">Creates a new sheet tab with this month\'s P&amp;L, customer, email, and loyalty summary.</p>' +
      '<button class="btn btn-primary" onclick="MNG_submitSaveReport()">Save Report to Sheet</button>' +
      '<pre id="mng-out" style="white-space:pre-wrap;font-size:13px;margin-top:12px;"></pre>' +
    '</div>';
}

function MNG_submitSaveReport() {
  var out = document.getElementById('mng-out');
  out.textContent = 'Saving...';
  STOCK_run('mngSaveMonthlyReport', [], function(res) { out.textContent = res; }, function(e) { out.textContent = 'Error: ' + e.message; });
}
