// Cliente web: conserva el token, consume la API con fetch y adapta las acciones al rol autenticado.
const state = {
    token: localStorage.getItem('uts-token'),
    user: null,
    view: 'home',
    module: 'students'
};
const modal = new bootstrap.Modal(document.getElementById('form-modal'));
const toast = new bootstrap.Toast(document.getElementById('app-toast'));
const page = document.getElementById('page-content');
const isAdmin = () => state.user && state.user.role === 'admin';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

// Todas las peticiones protegidas agregan el token y muestran errores devueltos por el servidor.
async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.body && typeof options.body !== 'string') {
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(options.body);
    }
    const response = await fetch(url, { ...options, headers });
    const data = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || 'No se pudo completar la solicitud.');
    return data;
}

function notify(message, type = 'success') {
    const element = document.getElementById('app-toast');
    element.className = `toast text-bg-${type}`;
    element.querySelector('.toast-body').textContent = message;
    toast.show();
}

function showLogin(message = '') {
    document.getElementById('app-screen').classList.add('d-none');
    document.getElementById('login-screen').classList.remove('d-none');
    document.getElementById('login-password').value = '';
    const alert = document.getElementById('login-alert');
    alert.className = message ? 'alert alert-info' : 'alert d-none';
    alert.textContent = message;
}

function showApp() {
    document.getElementById('login-screen').classList.add('d-none');
    document.getElementById('app-screen').classList.remove('d-none');
    document.querySelectorAll('.admin-only').forEach((item) => item.classList.toggle('d-none', !isAdmin()));
    document.getElementById('user-name').textContent = state.user.name;
    document.getElementById('user-role').textContent = isAdmin() ? 'Administrador' : 'Usuario global';
    document.getElementById('user-avatar').textContent = state.user.name.trim().charAt(0).toUpperCase();
    updateDate();
    render();
}

function updateDate() {
    document.getElementById('current-date').textContent = new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'full', timeStyle: 'short'
    }).format(new Date());
}

// El acceso normaliza los datos en la API; el registro público siempre crea un usuario de solo lectura.
document.getElementById('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
        const result = await api('/api/auth/login', {
            method: 'POST',
            body: { username: form.get('username'), password: form.get('password') }
        });
        document.getElementById('change-password-global').addEventListener('click', openPasswordChange);
        state.token = result.token;
        state.user = result.user;
        localStorage.setItem('uts-token', state.token);
        showApp();
    } catch (error) {
        const alert = document.getElementById('login-alert');
        alert.className = 'alert alert-danger';
        alert.textContent = error.message;
    }
});
document.getElementById('register-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
        await api('/api/auth/register', {
            method: 'POST',
            body: Object.fromEntries(form.entries())
        });
        event.currentTarget.reset();
        document.getElementById('toggle-register').click();
        const alert = document.getElementById('login-alert');
        alert.className = 'alert alert-success';
        alert.textContent = 'Cuenta creada. Inicia sesión con tus nuevos datos.';
    } catch (error) {
        const alert = document.getElementById('login-alert');
        alert.className = 'alert alert-danger';
        alert.textContent = error.message;
    }
});
document.getElementById('toggle-register').addEventListener('click', () => {
    const registering = document.getElementById('register-form').classList.toggle('d-none') === false;
    document.getElementById('login-form').classList.toggle('d-none', registering);
    document.getElementById('login-title').textContent = registering ? 'Crear cuenta' : 'Bienvenido';
    document.getElementById('toggle-register').textContent = registering ? '¿Ya tienes cuenta? Inicia sesión' : '¿No tienes cuenta? Regístrate';
    document.getElementById('login-alert').className = 'alert d-none';
});

// Comprueba que una sesión recordada siga vigente antes de mostrar la aplicación.
async function resumeSession() {
    if (!state.token) return;
    try {
        const result = await api('/api/auth/me');
        state.user = result.user;
        showApp();
    } catch {
        localStorage.removeItem('uts-token');
        state.token = null;
        showLogin('La sesión expiró. Vuelve a ingresar.');
    }
}

document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', (event) => {
        event.preventDefault();
        state.view = button.dataset.view;
        document.querySelectorAll('.sidebar .nav-link').forEach((link) => link.classList.toggle('active', link.dataset.view === state.view));
        render();
    });
});
document.getElementById('logout-button').addEventListener('click', () => {
    localStorage.removeItem('uts-token');
    state.token = null;
    state.user = null;
    showLogin('Sesión cerrada. ¡Gracias por utilizar el portal académico!');
});

// Inicio presenta los indicadores generales y los resultados de cada curso.
async function renderHome() {
    const [stats, courses] = await Promise.all([api('/api/stats/dashboard'), api('/api/stats/courses')]);
    page.innerHTML = `
        <section class="institution-banner">
            <div class="banner-logo">UTS</div>
            <div><p class="eyebrow mb-1">UNIDADES TECNOLÓGICAS DE SANTANDER</p>
            <h1>Tecnología en Desarrollo de Sistemas Informáticos</h1>
            <p class="mb-0">Programación WEB – Proyecto Corte 3 <span class="banner-divider">·</span> Profesor: Carlos Adolfo Beltrán Castro</p></div>
        </section>
        <div class="page-heading"><div><span class="eyebrow">RESUMEN</span><h2>Inicio</h2><p>Estado actual de la gestión académica.</p></div></div>
        <div class="row g-3 mb-4">
            ${statCard('Estudiantes', stats.students, 'bi-people', 'accent-blue')}
            ${statCard('Cursos', stats.courses, 'bi-journal-bookmark', 'accent-purple')}
            ${statCard('Promedio general', Number(stats.averageGrade).toFixed(2), 'bi-graph-up-arrow', 'accent-gold')}
        </div>
        <section class="content-card">
            <div class="card-heading"><div><span class="eyebrow">RENDIMIENTO</span><h3>Estadísticas por curso</h3></div><button class="btn btn-sm btn-outline-primary" data-open-module="courses">Ver cursos</button></div>
            ${courseStatsTable(courses)}
        </section>`;
}

function statCard(label, value, icon, accent) {
    return `<div class="col-md-4"><div class="stat-card ${accent}"><span class="stat-icon"><i class="bi ${icon}"></i></span><div><span>${label}</span><strong>${escapeHtml(value)}</strong></div></div></div>`;
}

function courseStatsTable(rows) {
    if (!rows.length) return '<div class="empty-state">Todavía no hay cursos para mostrar.</div>';
    return `<div class="table-responsive"><table class="table align-middle"><thead><tr><th>Código</th><th>Curso</th><th>Promedio</th><th>Aprobados</th><th>Reprobados</th></tr></thead><tbody>${rows.map((row) => `
        <tr><td><span class="code-pill">${escapeHtml(row.code)}</span></td><td class="fw-semibold">${escapeHtml(row.name)}</td>
        <td>${Number(row.average_grade).toFixed(2)}</td><td><span class="status-good">${row.approved}</span></td><td><span class="status-bad">${row.failed}</span></td></tr>`).join('')}</tbody></table></div>`;
}

const modules = [
    { id: 'students', label: 'Estudiantes', icon: 'bi-people' },
    { id: 'courses', label: 'Cursos', icon: 'bi-journal-bookmark' },
    { id: 'enrollments', label: 'Inscripciones', icon: 'bi-card-checklist' },
    { id: 'grades', label: 'Calificaciones', icon: 'bi-award' }
];
const moduleFields = {
    students: [
        { name: 'code', label: 'Código', required: true },
        { name: 'name', label: 'Nombre completo', required: true },
        { name: 'email', label: 'Correo electrónico', type: 'email', required: true },
        { name: 'program', label: 'Programa académico', required: true }
    ],
    courses: [
        { name: 'code', label: 'Código', required: true },
        { name: 'name', label: 'Nombre del curso', required: true },
        { name: 'credits', label: 'Créditos', type: 'number', min: 1, required: true },
        { name: 'semester', label: 'Semestre', required: true }
    ],
    users: [
        { name: 'username', label: 'Usuario', required: true },
        { name: 'name', label: 'Nombre completo', required: true },
        { name: 'email', label: 'Correo electrónico', type: 'email', required: true },
        { name: 'role', label: 'Perfil', type: 'select', options: [['admin', 'Administrador'], ['user', 'Usuario global']], required: true },
        { name: 'password', label: 'Contraseña (mínimo 8 caracteres)', type: 'password', minlength: 8, required: true }
    ]
};

// La sección API ofrece consultas y formularios de escritura sobre los endpoints académicos.
async function renderApi() {
    const tabs = modules.map((item) => `<button class="module-tab ${state.module === item.id ? 'active' : ''}" data-module="${item.id}"><i class="bi ${item.icon}"></i>${item.label}</button>`).join('');
    page.innerHTML = `<div class="page-heading"><div><span class="eyebrow">DATOS ACADÉMICOS</span><h2>API REST</h2><p>Consulta estudiantes, cursos, inscripciones y calificaciones.</p></div></div>
        <div class="module-tabs">${tabs}</div><section id="module-content" class="content-card"><div class="loading-state"><span class="spinner-border spinner-border-sm"></span> Cargando datos...</div></section>`;
    document.querySelectorAll('[data-module]').forEach((button) => button.addEventListener('click', () => {
        state.module = button.dataset.module;
        renderApi().catch((error) => notify(error.message, 'danger'));
    }));
    await renderModule();
}

async function renderModule(search = '') {
    const container = document.getElementById('module-content');
    let rows;
    if (state.module === 'students') {
        rows = await api(`/api/students?search=${encodeURIComponent(search)}`);
        container.innerHTML = `
            <div class="card-heading"><div><span class="eyebrow">DIRECTORIO</span><h3>Estudiantes</h3></div>
                <div class="toolbar"><input id="student-search" class="form-control form-control-sm" placeholder="Buscar nombre o código" value="${escapeHtml(search)}"><button id="search-button" class="btn btn-sm btn-outline-secondary"><i class="bi bi-search"></i></button>${isAdmin() ? '<button class="btn btn-sm btn-primary" data-create="students"><i class="bi bi-plus-lg"></i> Nuevo estudiante</button>' : ''}</div>
            </div>${dataTable(rows, ['code', 'name', 'email', 'program'], ['Código', 'Nombre', 'Correo', 'Programa'], 'students')}`;
        document.getElementById('search-button').addEventListener('click', () => renderModule(document.getElementById('student-search').value).catch(showError));
        document.getElementById('student-search').addEventListener('keydown', (event) => {
            if (event.key === 'Enter') renderModule(event.currentTarget.value).catch(showError);
        });
    } else if (state.module === 'courses') {
        [rows,] = await Promise.all([api('/api/courses')]);
        const stats = await api('/api/stats/courses');
        container.innerHTML = `<div class="card-heading"><div><span class="eyebrow">OFERTA ACADÉMICA</span><h3>Cursos</h3></div>${isAdmin() ? '<button class="btn btn-sm btn-primary" data-create="courses"><i class="bi bi-plus-lg"></i> Nuevo curso</button>' : ''}</div>${courseStatsTable(stats)}<h4 class="subsection-title">Listado de cursos</h4>${dataTable(rows, ['code', 'name', 'credits', 'semester'], ['Código', 'Curso', 'Créditos', 'Semestre'], 'courses')}`;
    } else {
        rows = await api('/api/enrollments');
        if (state.module === 'enrollments') {
            container.innerHTML = `<div class="card-heading"><div><span class="eyebrow">MATRÍCULA</span><h3>Inscripciones</h3></div>${isAdmin() ? '<button class="btn btn-sm btn-primary" data-create="enrollments"><i class="bi bi-plus-lg"></i> Inscribir estudiante</button>' : ''}</div>${enrollmentTable(rows, false)}`;
        } else {
            container.innerHTML = `<div class="card-heading"><div><span class="eyebrow">EVALUACIONES</span><h3>Calificaciones</h3></div></div><p class="text-secondary small">La nota final se calcula automáticamente con tres parciales ponderados (escala de 0 a 5).</p>${enrollmentTable(rows, true)}`;
        }
    }
    bindTableActions(container, state.module, rows);
    container.querySelectorAll('[data-create]').forEach((button) => button.addEventListener('click', () => openCreate(button.dataset.create).catch(showError)));
}

function dataTable(rows, keys, labels, resource) {
    if (!rows.length) return '<div class="empty-state">No hay registros. Puedes crear el primero con el botón superior.</div>';
    return `<div class="table-responsive"><table class="table align-middle"><thead><tr>${labels.map((label) => `<th>${label}</th>`).join('')}<th class="text-end">Acciones</th></tr></thead><tbody>${rows.map((row) => `
        <tr data-id="${row.id}">${keys.map((key) => `<td>${key === 'code' ? `<span class="code-pill">${escapeHtml(row[key])}</span>` : escapeHtml(row[key])}</td>`).join('')}
        <td class="text-end"><div class="table-actions"><button class="icon-button" title="Ver detalle" data-detail="${resource}:${row.id}"><i class="bi bi-eye"></i></button>
        ${isAdmin() ? `<button class="icon-button" title="Editar" data-edit="${resource}:${row.id}"><i class="bi bi-pencil"></i></button><button class="icon-button text-danger" title="Eliminar" data-delete="${resource}:${row.id}"><i class="bi bi-trash"></i></button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

function enrollmentTable(rows, withGrades) {
    if (!rows.length) return '<div class="empty-state">Aún no hay inscripciones registradas.</div>';
    return `<div class="table-responsive"><table class="table align-middle"><thead><tr><th>Estudiante</th><th>Curso</th><th>Nota final</th><th class="text-end">Acciones</th></tr></thead><tbody>${rows.map((row) => `
        <tr><td><span class="code-pill">${escapeHtml(row.student_code)}</span> ${escapeHtml(row.student_name)}</td><td>${escapeHtml(row.course_name)} <span class="text-secondary">(${escapeHtml(row.course_code)})</span></td>
        <td>${row.final_grade === null ? '<span class="text-secondary">Pendiente</span>' : `<strong class="${row.final_grade >= 3 ? 'status-good' : 'status-bad'}">${Number(row.final_grade).toFixed(2)}</strong>`}</td>
        <td class="text-end"><div class="table-actions">${withGrades && isAdmin() ? `<button class="icon-button" title="Registrar calificaciones" data-grade="${row.id}"><i class="bi bi-pencil-square"></i></button>` : ''}
        ${!withGrades ? `<button class="icon-button" title="Ver calificaciones del estudiante" data-student-grades="${row.student_id}"><i class="bi bi-person-lines-fill"></i></button><button class="icon-button" title="Ver estudiantes del curso" data-course-students="${row.course_id}"><i class="bi bi-people"></i></button>` : ''}
        ${isAdmin() ? `<button class="icon-button text-danger" title="Eliminar inscripción" data-delete-enrollment="${row.id}"><i class="bi bi-trash"></i></button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

// Los detalles se consultan en endpoints específicos y se muestran sin ejecutar cambios en el servidor.
function bindTableActions(container, resource, rows) {
    container.querySelectorAll('[data-edit]').forEach((button) => button.addEventListener('click', () => {
        const [type, id] = button.dataset.edit.split(':');
        openEdit(type, id, rows.find((row) => String(row.id) === id)).catch(showError);
    }));
    container.querySelectorAll('[data-delete]').forEach((button) => button.addEventListener('click', () => {
        const [type, id] = button.dataset.delete.split(':');
        removeRecord(type, id);
    }));
    container.querySelectorAll('[data-detail]').forEach((button) => button.addEventListener('click', async () => {
        const [type, id] = button.dataset.detail.split(':');
        try {
            const result = await api(`/api/${type}/${id}`);
            showDetails(type === 'students' ? 'Detalle del estudiante' : 'Detalle del curso', result);
        } catch (error) { showError(error); }
    }));
    container.querySelectorAll('[data-grade]').forEach((button) => button.addEventListener('click', () => openGrades(button.dataset.grade).catch(showError)));
    container.querySelectorAll('[data-student-grades]').forEach((button) => button.addEventListener('click', async () => {
        try {
            const results = await api(`/api/students/${button.dataset.studentGrades}/grades`);
            showDetails('Calificaciones del estudiante', results);
        } catch (error) { showError(error); }
    }));
    container.querySelectorAll('[data-course-students]').forEach((button) => button.addEventListener('click', async () => {
        try {
            const results = await api(`/api/courses/${button.dataset.courseStudents}/students`);
            showDetails('Estudiantes inscritos en el curso', results);
        } catch (error) { showError(error); }
    }));
    container.querySelectorAll('[data-delete-enrollment]').forEach((button) => button.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta inscripción y sus calificaciones?')) return;
        try {
            await api(`/api/enrollments/${button.dataset.deleteEnrollment}`, { method: 'DELETE' });
            notify('Inscripción eliminada.');
            renderModule().catch(showError);
        } catch (error) { showError(error); }
    }));
}

// Configuración permite a los administradores administrar cuentas y a cualquier usuario cambiar su contraseña.
async function renderSettings() {
    if (!isAdmin()) {
        state.view = 'home';
        return renderHome();
    }
    const users = await api('/api/users');
    page.innerHTML = `<div class="page-heading"><div><span class="eyebrow">ADMINISTRACIÓN</span><h2>Configuración</h2><p>Gestiona cuentas y seguridad de acceso.</p></div></div>
        <section class="content-card"><div class="card-heading"><div><span class="eyebrow">USUARIOS</span><h3>Cuentas del sistema</h3></div><button class="btn btn-sm btn-primary" data-create="users"><i class="bi bi-person-plus"></i> Nuevo usuario</button></div>
        ${dataTable(users, ['username', 'name', 'email', 'role'], ['Usuario', 'Nombre', 'Correo', 'Perfil'], 'users')}</section>
        <section class="content-card password-card"><div><span class="eyebrow">SEGURIDAD</span><h3>Cambiar mi contraseña</h3><p class="text-secondary mb-0">Actualiza la clave de tu cuenta personal.</p></div><button id="change-password" class="btn btn-outline-primary">Cambiar contraseña</button></section>`;
    bindTableActions(page, 'users', users);
    page.querySelectorAll('[data-create]').forEach((button) => button.addEventListener('click', () => openCreate('users').catch(showError)));
    document.getElementById('change-password').addEventListener('click', openPasswordChange);
}

function showDetails(title, data) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-fields').innerHTML = `<pre class="details-json">${escapeHtml(JSON.stringify(data, null, 2))}</pre>`;
    document.querySelector('#modal-form .modal-footer').classList.add('d-none');
    document.getElementById('modal-form').onsubmit = null;
    modal.show();
}

// Construye formularios desde definiciones reutilizables para altas, ediciones e inscripciones.
function fieldMarkup(field, value = '') {
    const id = `field-${field.name}`;
    if (field.type === 'select') {
        return `<div class="mb-3"><label class="form-label" for="${id}">${field.label}</label><select class="form-select" id="${id}" name="${field.name}" ${field.required ? 'required' : ''}>${field.options.map(([key, label]) => `<option value="${key}" ${String(value) === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`;
    }
    return `<div class="mb-3"><label class="form-label" for="${id}">${field.label}</label><input class="form-control" id="${id}" name="${field.name}" type="${field.type || 'text'}" value="${field.type === 'password' ? '' : escapeHtml(value)}" ${field.min !== undefined ? `min="${field.min}"` : ''} ${field.max !== undefined ? `max="${field.max}"` : ''} ${field.minlength ? `minlength="${field.minlength}"` : ''} ${field.required ? 'required' : ''}></div>`;
}

async function openCreate(resource) {
    let fields = moduleFields[resource] || [];
    if (resource === 'enrollments') {
        const [students, courses] = await Promise.all([api('/api/students'), api('/api/courses')]);
        fields = [
            { name: 'studentId', label: 'Estudiante', type: 'select', options: students.map((row) => [row.id, `${row.code} — ${row.name}`]), required: true },
            { name: 'courseId', label: 'Curso', type: 'select', options: courses.map((row) => [row.id, `${row.code} — ${row.name}`]), required: true }
        ];
    }
    if (!fields.length) return;
    showForm(`Crear ${resource === 'users' ? 'usuario' : resource === 'students' ? 'estudiante' : resource === 'courses' ? 'curso' : 'inscripción'}`, fields, async (values) => {
        await api(`/api/${resource}`, { method: 'POST', body: values });
        notify('Registro creado correctamente.');
        await render();
    });
}

async function openEdit(resource, id, record) {
    const fields = moduleFields[resource].filter((field) => field.name !== 'password');
    if (resource === 'users') fields.push({ name: 'password', label: 'Nueva contraseña (opcional)', type: 'password', minlength: 8 });
    showForm('Editar registro', fields, async (values) => {
        Object.keys(values).forEach((key) => { if (!values[key]) delete values[key]; });
        await api(`/api/${resource}/${id}`, { method: 'PUT', body: values });
        notify('Cambios guardados.');
        await render();
    }, record);
}

function showForm(title, fields, onSave, values = {}) {
    document.getElementById('modal-title').textContent = title;
    document.querySelector('#modal-form .modal-footer').classList.remove('d-none');
    document.getElementById('modal-fields').innerHTML = fields.map((field) => fieldMarkup(field, values[field.name] ?? '')).join('');
    document.getElementById('modal-form').onsubmit = async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget).entries());
        try {
            await onSave(data);
            modal.hide();
        } catch (error) { showError(error); }
    };
    modal.show();
}

async function removeRecord(resource, id) {
    if (!confirm('¿Eliminar este registro? Esta acción no se puede deshacer.')) return;
    try {
        await api(`/api/${resource}/${id}`, { method: 'DELETE' });
        notify('Registro eliminado.');
        await render();
    } catch (error) { showError(error); }
}

async function openGrades(enrollmentId) {
    const fields = [
        { name: 'score1', label: 'Calificación parcial 1 (0 a 5)', type: 'number', min: 0, max: 5, required: true },
        { name: 'weight1', label: 'Porcentaje parcial 1', type: 'number', min: 0, required: true },
        { name: 'score2', label: 'Calificación parcial 2 (0 a 5)', type: 'number', min: 0, max: 5, required: true },
        { name: 'weight2', label: 'Porcentaje parcial 2', type: 'number', min: 0, required: true },
        { name: 'score3', label: 'Calificación parcial 3 (0 a 5)', type: 'number', min: 0, max: 5, required: true },
        { name: 'weight3', label: 'Porcentaje parcial 3', type: 'number', min: 0, required: true }
    ];
    showForm('Registrar calificaciones parciales', fields, async (values) => {
        await api(`/api/enrollments/${enrollmentId}/grades`, { method: 'PUT', body: values });
        notify('Calificación final calculada y guardada.');
        await renderModule();
    }, { weight1: 30, weight2: 30, weight3: 40 });
}

function openPasswordChange() {
    showForm('Cambiar mi contraseña', [
        { name: 'currentPassword', label: 'Contraseña actual', type: 'password', required: true },
        { name: 'newPassword', label: 'Nueva contraseña (mínimo 8 caracteres)', type: 'password', minlength: 8, required: true }
    ], async (values) => {
        await api('/api/auth/password', { method: 'PUT', body: values });
        notify('Contraseña actualizada.');
    });
}

function showError(error) {
    notify(error.message || 'Ocurrió un error inesperado.', 'danger');
}

document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-module]');
    if (!button) return;
    state.view = 'api';
    state.module = button.dataset.openModule;
    document.querySelectorAll('.sidebar .nav-link').forEach((link) => link.classList.toggle('active', link.dataset.view === 'api'));
    render().catch(showError);
});

// Renderiza la vista activa y deriva al login si una petición detecta un token expirado.
async function render() {
    try {
        if (state.view === 'home') await renderHome();
        else if (state.view === 'api') await renderApi();
        else if (state.view === 'settings') await renderSettings();
    } catch (error) {
        if (/token|sesión/i.test(error.message)) {
            localStorage.removeItem('uts-token');
            state.token = null;
            state.user = null;
            return showLogin('La sesión expiró. Vuelve a ingresar.');
        }
        throw error;
    }
}

setInterval(updateDate, 60_000);
resumeSession().catch(showError);
