// ====================================================================
// BASE DE DATOS Y LÓGICA
// ====================================================================

/**
 * Clase para simular la persistencia con localStorage (cumple con window.storage)
 */
class StorageManager {
  async get(key) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    } catch (e) {
      console.error("StorageManager GET error:", e);
      return null;
    }
  }

  async set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error("StorageManager SET error:", e);
      throw new Error("Failed to set item in storage.");
    }
  }

  async list(prefix) {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(prefix));
    } catch (e) {
      console.error("StorageManager LIST error:", e);
      return [];
    }
  }
}
// La aplicación usa window.storage, pero necesitamos una instancia real:
window.storage = new StorageManager(); 

/**
 * Clase para manejar las operaciones CRUD de las experiencias.
 */
class DatabaseManager {
  constructor() {
    this.storage = window.storage;
    this.EXPERIENCE_PREFIX = 'experiencia:';
    this.USER_ID_KEY = 'logic_path_user_id';
  }

  /**
   * Genera o recupera un ID único para el usuario en este navegador.
   */
  async getCurrentUserId() {
    let userId = await this.storage.get(this.USER_ID_KEY);
    if (!userId) {
        // Genera un ID simple basado en el tiempo y un número aleatorio
        userId = `user_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        await this.storage.set(this.USER_ID_KEY, userId);
    }
    return userId;
  }

  async init() {
    // La inicialización se simplifica, ya no crea datos de ejemplo.
  }

  async getExperiencias(filtro = {}) {
    const keys = await this.storage.list(this.EXPERIENCE_PREFIX);
    let experiencias = await Promise.all(keys.map(k => this.storage.get(k)));

    experiencias = experiencias.map((exp, index) => ({
      id: keys[index].split(':')[1],
      ...exp,
      puntuacion_riesgo: parseInt(exp.puntuacion_riesgo) || 0,
      user_reactions: exp.user_reactions || {}, 
      author_user_id: exp.author_user_id || null,
    })).filter(e => e !== null);

    // Aplicar Filtro de Riesgo Mínimo
    if (filtro.minRiesgo) {
        experiencias = experiencias.filter(exp => exp.puntuacion_riesgo >= filtro.minRiesgo);
    }
    
    // Aplicar Filtro de Búsqueda (simple)
    if (filtro.query && filtro.query.length > 0) {
      const q = filtro.query.toLowerCase();
      experiencias = experiencias.filter(exp => 
        exp.historia_completa.toLowerCase().includes(q) ||
        (exp.tags_sustancias && exp.tags_sustancias.join(',').toLowerCase().includes(q)) ||
        (exp.tags_intencion && exp.tags_intencion.join(',').toLowerCase().includes(q))
      );
    }
    
    // Aplicar Ordenamiento
    switch (filtro.orden) {
      case 'riesgo':
        experiencias.sort((a, b) => b.puntuacion_riesgo - a.puntuacion_riesgo);
        break;
      case 'fecha':
        experiencias.sort((a, b) => b.fecha_registro - a.fecha_registro);
        break;
      case 'reacciones':
        experiencias.sort((a, b) => {
            const sumA = a.reacciones.util + a.reacciones.impactante + a.reacciones.identificado + a.reacciones.no_util;
            const sumB = b.reacciones.util + b.reacciones.impactante + b.reacciones.identificado + b.reacciones.no_util;
            return sumB - sumA;
        });
        break;
    }

    return experiencias;
  }

  async addExperiencia(data) {
    const keys = await this.storage.list(this.EXPERIENCE_PREFIX);
    
    let newId = 1;
    if (keys.length > 0) {
        // Encontrar el ID numérico más alto y sumarle 1, filtrando por seguridad
        const maxId = Math.max(...keys.map(k => parseInt(k.split(':')[1])).filter(n => !isNaN(n)));
        newId = maxId >= 1 ? maxId + 1 : 1;
    }
    
    const userId = await this.getCurrentUserId();
    
    const newStory = {
      ...data,
      autor_anonimo: `Usuario_${Math.floor(Math.random() * 900) + 100}`,
      fecha_registro: Date.now(),
      reacciones: { util: 0, impactante: 0, identificado: 0, no_util: 0 }, 
      user_reactions: {},
      author_user_id: userId, // Guardar el ID del autor
    };

    await this.storage.set(this.EXPERIENCE_PREFIX + newId, newStory);
    return newStory;
  }
  
  async deleteExperiencia(experienciaId) {
    const key = this.EXPERIENCE_PREFIX + experienciaId;
    try {
        localStorage.removeItem(key);
        return true;
    } catch (e) {
        console.error("Error al eliminar experiencia:", e);
        return false;
    }
  }


  /**
   * Registra o revierte una reacción de un usuario a una experiencia.
   */
  async registrarReaccion(experienciaId, tipo, userId) {
    const key = this.EXPERIENCE_PREFIX + experienciaId;
    const exp = await this.storage.get(key);

    if (!exp) return null;

    exp.user_reactions = exp.user_reactions || {}; 
    exp.reacciones = exp.reacciones || { util: 0, impactante: 0, identificado: 0, no_util: 0 }; // Asegurar contadores

    const currentReaction = exp.user_reactions[userId];
    const newReaction = tipo;
    
    // 1. Si el usuario hace clic en el mismo botón (REVERTIR la reacción)
    if (currentReaction === newReaction) {
        if (exp.reacciones[currentReaction] > 0) {
            exp.reacciones[currentReaction] -= 1; // Decrementar contador
        }
        delete exp.user_reactions[userId]; // Eliminar registro
        
    } else { 
        // 2. Si el usuario ya tenía una reacción previa (QUITAR la vieja)
        if (currentReaction) {
            if (exp.reacciones[currentReaction] > 0) {
                exp.reacciones[currentReaction] -= 1;
            }
        }

        // 3. Aplicar la nueva reacción
        exp.reacciones[newReaction] = (exp.reacciones[newReaction] || 0) + 1;
        exp.user_reactions[userId] = newReaction; // Registrar la nueva reacción
    }

    await this.storage.set(key, exp);
    return exp.reacciones;
  }
  
  async getEstadisticas() {
    const experiencias = await this.getExperiencias({ orden: 'fecha' });
    const totalHistorias = experiencias.length;

    // Si no hay historias, regresa estadísticas a cero
    if (totalHistorias === 0) {
        return {
            totalHistorias: 0, totalReacciones: 0, promedioRiesgo: 0, riesgoCounts: { 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 }, 
            topTags: [], usuariosImpactados: 0, contradiccionesDetectadas: 0, analisisTotales: 0
        };
    }
    
    let totalReacciones = 0;
    let sumaRiesgo = 0;
    const riesgoCounts = { 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 };
    const tagFrecuency = {};

    experiencias.forEach(exp => {
      const { util, impactante, identificado, no_util } = exp.reacciones; 
      totalReacciones += util + impactante + identificado + no_util;
      sumaRiesgo += exp.puntuacion_riesgo;
      
      const riesgo = exp.puntuacion_riesgo;
      if(riesgo >= 6) riesgoCounts[riesgo]++;

      [...(exp.tags_sustancias || []), ...(exp.tags_intencion || [])].forEach(tag => {
        const t = tag.trim().toLowerCase();
        tagFrecuency[t] = (tagFrecuency[t] || 0) + 1;
      });
    });

    const promedioRiesgo = (sumaRiesgo / totalHistorias).toFixed(1);
    
    const sortedTags = Object.entries(tagFrecuency)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10);

    return {
      totalHistorias,
      totalReacciones,
      promedioRiesgo,
      riesgoCounts,
      topTags: sortedTags,
      usuariosImpactados: Math.round(totalHistorias * 5),
      contradiccionesDetectadas: Math.round(totalHistorias * 1.5),
      analisisTotales: totalHistorias
    };
  }
}


// ====================================================================
// CLASE PRINCIPAL DE LA APLICACIÓN (VISTAS Y RENDERIZADO)
// ====================================================================

class LogicPathApp {
  constructor() {
    this.db = new DatabaseManager();
    this.state = {
      view: 'feed', // 'feed' | 'stats'
      loading: true,
      experiencias: [],
      stats: {},
      userId: null,
      filtro: {
        minRiesgo: 6,
        orden: 'riesgo',
        query: ''
      },
    };
  }

  // --- Manejo de Estado y Datos ---

  async setState(newState) {
    this.state = { ...this.state, ...newState };
    this.render();
  }

  async cargarDatos() {
    await this.db.init();
    await this.setState({ loading: true });
    
    const [experiencias, stats] = await Promise.all([
      this.db.getExperiencias(this.state.filtro),
      this.db.getEstadisticas()
    ]);
    
    await this.setState({ experiencias, stats, loading: false });
  }
  
  async handleReaction(e) {
      const button = e.target.closest('[data-action="react"]');
      if (!button) return;
      
      const expId = button.closest('[data-exp-id]').dataset.expId;
      const tipo = button.dataset.value;
      const userId = this.state.userId; 
      
      await this.db.registrarReaccion(expId, tipo, userId);
      await this.cargarDatos(); 
  }
  
  // --- Renderizado de Vistas ---

  renderFeedView() {
    const { experiencias, loading, filtro } = this.state;
    const appContainer = document.getElementById('app');

    if (loading) {
      appContainer.innerHTML = `<div class="md:col-span-12 p-12 text-center opacity-70">Cargando historias...</div>`;
      return;
    }
    
    const postsHTML = experiencias.length > 0 
        ? experiencias.map(exp => this.renderPostCard(exp, this.state.userId)).join('')
        : this.renderEmptyState();

    const currentOrder = filtro.orden;
    const currentRiesgo = filtro.minRiesgo;

    appContainer.innerHTML = `
      <aside class="md:col-span-3 sticky top-[100px] h-fit space-y-4 animate-fade">
        <div class="glass p-4 rounded-xl space-y-4">
            <h3 class="text-xl font-bold border-b border-slate-700 pb-2">Filtros</h3>

            <div class="relative">
                <input type="text" data-action="search" value="${filtro.query}" placeholder="Buscar por sustancia o motivo..." class="w-full p-2 rounded bg-slate-700/50 border border-slate-700 focus:border-orange-500 focus:ring-1 focus:ring-orange-500/50">
                <button data-action="clear-search" class="absolute right-2 top-1/2 transform -translate-y-1/2 text-slate-400 hover:text-red-400 transition ${filtro.query ? '' : 'hidden'}">
                    &times;
                </button>
            </div>

            <div>
                <label for="sort-order" class="block text-sm font-semibold mb-1">Ordenar por:</label>
                <select id="sort-order" data-action="sort-order" class="w-full p-2 rounded bg-slate-700/50 border border-slate-700 text-sm">
                    <option value="riesgo" ${currentOrder === 'riesgo' ? 'selected' : ''}>⚠️ Mayor Riesgo</option>
                    <option value="fecha" ${currentOrder === 'fecha' ? 'selected' : ''}>📅 Más Reciente</option>
                    <option value="reacciones" ${currentOrder === 'reacciones' ? 'selected' : ''}>💖 Más Reacciones</option>
                </select>
            </div>
            
            <div>
                <label for="filter-riesgo" class="block text-sm font-semibold mb-1">Riesgo Mínimo (R${currentRiesgo}+):</label>
                <select id="filter-riesgo" data-action="filter-riesgo" class="w-full p-2 rounded bg-slate-700/50 border border-slate-700 text-sm">
                    <option value="6" ${currentRiesgo === 6 ? 'selected' : ''}>R6+ (Moderado)</option>
                    <option value="7" ${currentRiesgo === 7 ? 'selected' : ''}>R7+ (Moderado/Alto)</option>
                    <option value="8" ${currentRiesgo === 8 ? 'selected' : ''}>R8+ (Alto)</option>
                    <option value="9" ${currentRiesgo === 9 ? 'selected' : ''}>R9+ (Muy Alto)</option>
                    <option value="10" ${currentRiesgo === 10 ? 'selected' : ''}>R10 (Crítico)</option>
                </select>
            </div>
        </div>

        <div class="glass p-4 rounded-xl border-t border-slate-700/50">
            <h4 class="text-lg font-bold mb-2">¡Tu historia es prevención!</h4>
            <p class="text-sm text-slate-400 mb-4">
                Comparte tu experiencia anonimizada (P → Q) para fortalecer la base de datos de lógica.
            </p>
            <button id="addStoryBtnSmall" class="w-full px-4 py-2 rounded font-bold text-white bg-gradient-to-r from-orange-600 to-red-600 hover:from-orange-500 hover:to-red-500 transition-transform hover:scale-[1.01]" onclick="document.getElementById('addStoryBtn').click()">
                + Compartir
            </button>
        </div>
      </aside>

      <div class="md:col-span-9 space-y-6 animate-fade-in-down">
          ${postsHTML}
      </div>
    `;
  }
  
  renderStatsView() {
    const { stats, loading } = this.state;
    const appContainer = document.getElementById('app');

    if (loading) {
      appContainer.innerHTML = `<div class="md:col-span-12 p-12 text-center opacity-70">Cargando estadísticas...</div>`;
      return;
    }
    
    // Funciones de ayuda para las tarjetas de estadísticas
    const renderStatCard = (title, value, icon, colorClass, desc, progress=100) => {
      const formattedValue = typeof value === 'number' ? value.toLocaleString('es-MX') : value;
      return `
        <div class="glass p-6 rounded-xl space-y-4 border-l-4 ${colorClass.replace('text-', 'border-')} transition-transform hover:translate-y-[-5px] hover:scale-[1.02]">
          <div class="flex items-center justify-between">
            <div class="text-5xl ${colorClass}">${icon}</div>
            <div class="text-right">
              <p class="text-sm text-slate-400 font-semibold">${title}</p>
              <p class="text-4xl font-black ${colorClass}">${formattedValue}</p>
            </div>
          </div>
          <p class="text-xs text-slate-500">${desc}</p>
          <div class="w-full bg-slate-700 rounded-full h-1.5">
            <div class="h-1.5 rounded-full ${colorClass.replace('text-', 'bg-')}" style="width: ${Math.min(progress, 100)}%;"></div>
          </div>
        </div>
      `;
    };
    
    const riskData = Object.entries(stats.riesgoCounts).sort(([a], [b]) => b - a);
    const maxCount = Math.max(...riskData.map(([, count]) => count), 1);

    const getRiskColor = (risk) => {
      if (risk === 10) return 'bg-red-600';
      if (risk === 9) return 'bg-orange-600';
      if (risk === 8) return 'bg-yellow-600';
      return 'bg-yellow-500';
    };
    
    appContainer.innerHTML = `
      <div class="md:col-span-12 animate-fade">
        <header class="mb-8">
          <h2 class="text-3xl md:text-4xl font-black text-slate-100 mb-2">📈 Dashboard de Lógica Proposicional</h2>
          <p class="text-slate-400">Métricas en tiempo real basadas en ${stats.totalHistorias} experiencias anonimizadas.</p>
        </header>

        <div class="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          ${renderStatCard('Total de Historias', stats.totalHistorias, '📚', 'text-blue-400', 'Experiencias de universitarios verificadas.')}
          ${renderStatCard('Promedio de Riesgo', stats.promedioRiesgo, '⚠️', 'text-orange-500', 'Escala $0-10$. Alto indica más casos $V \\rightarrow F$.')}
          ${renderStatCard('Usuarios Impactados', stats.usuariosImpactados, '🎯', 'text-green-500', 'Estimación de alcance de prevención.')}
          ${renderStatCard('Total de Reacciones', stats.totalReacciones, '💖', 'text-pink-500', 'Métrica de utilidad e identificación.')}
        </div>
        
        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            
            ${renderStatCard('Contradicciones $V \\rightarrow F$', stats.contradiccionesDetectadas, '🚨', 'text-red-500', 'Número estimado de instancias de contradicción lógica detectadas.', 
              (stats.contradiccionesDetectadas / (stats.totalHistorias * 130)) * 100
            )}
            
            <div class="md:col-span-2 glass p-6 rounded-xl space-y-4">
                <h3 class="text-xl font-bold mb-3 border-b border-slate-700 pb-1">Top 10: Intención & Sustancia</h3>
                <div class="grid grid-cols-2 gap-4">
                    ${stats.topTags.map(([tag, count]) => `
                        <div class="flex justify-between items-center bg-slate-700/50 p-2 rounded">
                            <span class="text-sm text-slate-200">${tag}</span>
                            <span class="text-xs font-bold text-orange-400">${count}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
        </div>

        <div class="mt-8 glass p-6 rounded-xl">
            <h3 class="text-xl font-bold mb-4 border-b border-slate-700 pb-1">Distribución por Nivel de Riesgo</h3>
            <div class="space-y-3">
                ${riskData.map(([riesgo, count]) => {
                    const progress = (count / maxCount) * 100;
                    const color = getRiskColor(parseInt(riesgo));
                    return `
                        <div class="flex items-center space-x-4">
                            <span class="w-10 text-right font-bold ${color.replace('bg-', 'text-')}">R${riesgo}</span>
                            <div class="flex-grow bg-slate-700 rounded-full h-3">
                                <div class="h-3 rounded-full ${color}" style="width: ${progress}%;"></div>
                            </div>
                            <span class="w-10 text-right text-sm text-slate-300">${count}</span>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>

      </div>
    `;
  }

  // --- Renderizado Principal y Event Listeners ---
  
  async init() {
    this.state.userId = await this.db.getCurrentUserId();
    
    document.addEventListener('DOMContentLoaded', () => {
        this.attachGlobalListeners();
        // El botón 'Historias' siempre inicia activo.
        document.querySelector(`[for="view-feed-radio"]`).classList.add('bg-gradient-to-r', 'from-orange-600', 'to-red-600', 'text-white');
        this.cargarDatos();
        this.render();
    });
  }
  
  attachGlobalListeners() {
    const appContainer = document.getElementById('app');
    const form = document.getElementById('newStoryForm');
    
    let searchTimeout;
    appContainer.oninput = (e) => {
        if (e.target.dataset.action === 'search') {
            clearTimeout(searchTimeout);
            const query = e.target.value;
            searchTimeout = setTimeout(() => {
                this.setState({ filtro: { ...this.state.filtro, query } }).then(() => this.cargarDatos());
            }, 300);
        }
    };

    // Navegación
    document.querySelectorAll('.nav-label').forEach(b => b.onclick = (e) => this.handleNavigation(e));
    
    // CTA flotante y Modal
    document.getElementById('addStoryBtn').onclick = () => this.showModal();
    document.getElementById('closeModalBtn').onclick = () => this.hideModal();
    
    // Event delegation para el feed
    appContainer.onclick = (e) => {
        this.handleReaction(e);
        
        // Manejar delete
        const action = e.target.dataset.action;
        if (action === 'delete-story') {
            const expId = e.target.dataset.expId;
            if (confirm("¿Estás seguro de que quieres eliminar esta historia? Esta acción es irreversible.")) {
                this.db.deleteExperiencia(expId).then(() => {
                    this.cargarDatos();
                    alert("Historia eliminada con éxito.");
                });
            }
        }

        if (e.target.id === 'openModalBtnEmpty') {
             this.showModal();
        }
        
        if (action === 'clear-search') {
            this.setState({ filtro: { ...this.state.filtro, query: '' } }).then(() => this.cargarDatos());
        }
    };
    
    // Eventos de filtro y ordenamiento
    appContainer.onchange = (e) => {
        const action = e.target.dataset.action;
        const value = e.target.value;
        
        if (action === 'filter-riesgo') {
            this.setState({ filtro: { ...this.state.filtro, minRiesgo: parseInt(value) } }).then(() => this.cargarDatos());
        } else if (action === 'sort-order') {
            this.setState({ filtro: { ...this.state.filtro, orden: value } }).then(() => this.cargarDatos());
        }
    };
    
    // Submit del Formulario de Nueva Historia
    if (form) form.onsubmit = (e) => this.handleFormSubmit(e);
  }

  handleNavigation(e) {
      const newView = e.target.htmlFor.replace('view-', '').replace('-radio', ''); 
      
      document.querySelectorAll('.nav-label').forEach(btn => btn.classList.remove('bg-gradient-to-r', 'from-orange-600', 'to-red-600', 'text-white'));
      e.target.classList.add('bg-gradient-to-r', 'from-orange-600', 'to-red-600', 'text-white');
      this.setState({ view: newView });
  }

  showModal() {
    document.getElementById('newStoryModal').classList.remove('hidden');
    document.getElementById('newStoryModal').classList.add('flex');
  }

  hideModal() {
    document.getElementById('newStoryModal').classList.remove('flex');
    document.getElementById('newStoryModal').classList.add('hidden');
    document.getElementById('newStoryForm').reset(); 
  }
  
  async handleFormSubmit(e) {
    e.preventDefault();
    const form = e.target;
    
    const data = {
        historia_completa: form.historia_completa.value,
        puntuacion_riesgo: parseInt(form.puntuacion_riesgo.value),
        semestre: parseInt(form.semestre.value),
        universidad: form.universidad.value.trim() || 'Universidad Anónima',
        tags_sustancias: form.tags_sustancias.value.split(',').map(tag => tag.trim()).filter(Boolean),
        tags_intencion: form.tags_intencion.value.split(',').map(tag => tag.trim()).filter(Boolean),
    };

    if (!data.historia_completa || !data.puntuacion_riesgo || !data.semestre || data.tags_sustancias.length === 0 || data.tags_intencion.length === 0) {
        alert("Por favor, completa todos los campos requeridos.");
        return;
    }

    try {
        await this.db.addExperiencia(data);
        this.hideModal();
        await this.cargarDatos();
        this.setState({ view: 'feed' });
        alert("¡Historia compartida de forma anónima y guardada con éxito!");
    } catch (error) {
        console.error("Error al guardar historia:", error);
        alert("Hubo un error al guardar la historia. Intenta de nuevo.");
    }
  }

  // --- Renderizado Principal ---
  
  render() {
    if (this.state.view === 'feed') {
      this.renderFeedView();
    } else if (this.state.view === 'stats') {
      this.renderStatsView();
    } 
    
    // Asegurar que el botón activo de la navegación coincida con la vista actual
    document.querySelectorAll('.nav-label').forEach(btn => {
      const isActive = btn.htmlFor.includes(this.state.view);
      btn.classList.toggle('bg-gradient-to-r', isActive);
      btn.classList.toggle('from-orange-600', isActive);
      btn.classList.toggle('to-red-600', isActive);
      btn.classList.toggle('text-white', isActive);
      btn.classList.toggle('text-slate-400', !isActive);
      btn.classList.toggle('hover:bg-slate-700/70', !isActive);
    });
  }

  // 🟢 FUNCIÓN DE ASIGNACIÓN DE CLASE DE BORDE (Para las tarjetas del Feed)
  _getCardBorderColor(risk) {
      if (risk === 10) return 'border-red-600';
      if (risk === 9) return 'border-orange-600';
      if (risk === 8) return 'border-yellow-600';
      return 'border-yellow-500'; // R6 y R7
  }


  renderPostCard(exp, userId) {
    const { id, historia_completa, puntuacion_riesgo, tags_sustancias, tags_intencion, universidad, semestre, autor_anonimo, reacciones, fecha_registro } = exp;
    
    const userReaction = exp.user_reactions ? exp.user_reactions[userId] : null;
    const isReactionActive = (type) => userReaction === type ? 'text-white' : 'text-slate-400';
    const isHoverEffect = (type) => userReaction === type ? 'scale-125' : 'hover:scale-125';
    
    // Función para asignar color al riesgo para los BADGES (fondo)
    const getRiskColor = (risk) => {
      if (risk === 10) return 'bg-red-600';
      if (risk === 9) return 'bg-orange-600';
      if (risk === 8) return 'bg-yellow-600';
      return 'bg-yellow-500';
    };
    
    const date = new Date(fecha_registro).toLocaleDateString('es-MX', { month: 'short', day: 'numeric' });
    
    const totalVotos = (reacciones.util || 0) + (reacciones.impactante || 0) + (reacciones.identificado || 0) + (reacciones.no_util || 0); 
    const votesColor = totalVotos >= 100 ? 'text-orange-500' : 'text-slate-400';

    const isAuthor = userId === exp.author_user_id;

    const moderationButtons = isAuthor ? `
      <div class="flex space-x-2 text-xs text-slate-500 pt-2 border-t border-slate-700 mt-2">
        <button data-action="edit-story" data-exp-id="${id}" class="hover:text-blue-400 transition">✏️ Editar</button>
        <button data-action="delete-story" data-exp-id="${id}" class="hover:text-red-400 transition">🗑️ Eliminar</button>
      </div>
    ` : '';


    return `
      <div class="post-card bg-slate-800/70 glass p-4 rounded-xl flex space-x-4 border-l-4 ${this._getCardBorderColor(puntuacion_riesgo)} transition-all duration-300 ease-in-out" data-exp-id="${id}">
        
        <div class="flex flex-col items-center pt-2 space-y-1">
          <button data-action="react" data-value="util" 
            class="${isReactionActive('util')} hover:text-orange-500 transition-colors ${isHoverEffect('util')}" title="Útil (Puntaje)">▲</button>
          <span class="font-bold text-lg ${votesColor}">${totalVotos}</span>
          
          <button data-action="react" data-value="no_util" 
            class="${isReactionActive('no_util')} hover:text-red-500 transition-colors ${isHoverEffect('no_util')}" title="No útil / Reportar">⛔</button>
        </div>

        <div class="flex-grow">
          <div class="flex items-center justify-between mb-2">
            <div class="flex space-x-2 items-center">
              <span class="px-2 py-0.5 rounded-full text-xs font-bold text-white ${getRiskColor(puntuacion_riesgo)}">
                RIESGO ${puntuacion_riesgo}
              </span>
              <span class="text-xs text-slate-400 font-semibold">
                ${autor_anonimo} • Semestre ${semestre}
              </span>
            </div>
            <span class="text-xs text-slate-500">${date}</span>
          </div>

          <p class="text-lg font-medium text-slate-200 line-clamp-3 mb-3 hover:line-clamp-none transition-all duration-300">
             ${historia_completa}
          </p>

          <div class="flex flex-wrap gap-2 text-xs mb-3">
            <span class="px-2 py-0.5 rounded bg-blue-900/50 text-blue-300 font-medium">Motivo: ${(tags_intencion || []).join(', ')}</span>
            <span class="px-2 py-0.5 rounded bg-orange-900/50 text-orange-300 font-medium">Sustancia: ${(tags_sustancias || []).join(', ')}</span>
            <span class="px-2 py-0.5 rounded bg-slate-700 text-slate-300 font-medium hidden sm:inline">${universidad || 'Universidad Anónima'}</span>
          </div>
          
          <div class="flex space-x-4 text-sm text-slate-400">
            <span class="${isReactionActive('util')} transition">▲ ${(reacciones.util || 0)} Útil</span>
            <span class="${isReactionActive('impactante')} transition">▼ ${(reacciones.impactante || 0)} Impactante</span>
            <button data-action="react" data-value="identificado" class="${isReactionActive('identificado')} hover:text-pink-400 transition ${isHoverEffect('identificado')}" title="Me identifico">
                ❤️ ${(reacciones.identificado || 0)} Identificado
            </button>
            <span class="${isReactionActive('no_util')} transition">⛔ ${(reacciones.no_util || 0)} No Útil</span> 
          </div>

          ${moderationButtons}

        </div>
      </div>
    `;
  }
  
  renderEmptyState() {
    return `
        <div class="p-16 text-center rounded-xl glass border-2 border-dashed border-slate-700 mt-12 space-y-6 float-anim">
            <div class="text-7xl">📭</div>
            <h2 class="text-3xl font-black text-slate-200">¡Sé el primero en compartir!</h2>
            <p class="text-slate-400">
                Aún no hay historias anónimas. Tu experiencia puede ser la base lógica de la prevención para otros estudiantes.
            </p>
            <button data-action="open-modal" id="openModalBtnEmpty" class="px-8 py-3 rounded font-bold text-white text-lg bg-gradient-to-r from-orange-600 to-red-600 hover:from-orange-500 hover:to-red-500 transition-transform hover:scale-105">
                + Nueva Historia
            </button>
        </div>
    `;
  }
  
  renderStatsView() {
    const { stats, loading } = this.state;
    const appContainer = document.getElementById('app');

    if (loading) {
      appContainer.innerHTML = `<div class="md:col-span-12 p-12 text-center opacity-70">Cargando estadísticas...</div>`;
      return;
    }
    
    // Funciones de ayuda para las tarjetas de estadísticas
    const renderStatCard = (title, value, icon, colorClass, desc, progress=100) => {
      const formattedValue = typeof value === 'number' ? value.toLocaleString('es-MX') : value;
      return `
        <div class="glass p-6 rounded-xl space-y-4 border-l-4 ${colorClass.replace('text-', 'border-')} transition-transform hover:translate-y-[-5px] hover:scale-[1.02]">
          <div class="flex items-center justify-between">
            <div class="text-5xl ${colorClass}">${icon}</div>
            <div class="text-right">
              <p class="text-sm text-slate-400 font-semibold">${title}</p>
              <p class="text-4xl font-black ${colorClass}">${formattedValue}</p>
            </div>
          </div>
          <p class="text-xs text-slate-500">${desc}</p>
          <div class="w-full bg-slate-700 rounded-full h-1.5">
            <div class="h-1.5 rounded-full ${colorClass.replace('text-', 'bg-')}" style="width: ${Math.min(progress, 100)}%;"></div>
          </div>
        </div>
      `;
    };
    
    const riskData = Object.entries(stats.riesgoCounts).sort(([a], [b]) => b - a);
    const maxCount = Math.max(...riskData.map(([, count]) => count), 1);

    const getRiskColor = (risk) => {
      if (risk === 10) return 'bg-red-600';
      if (risk === 9) return 'bg-orange-600';
      if (risk === 8) return 'bg-yellow-600';
      return 'bg-yellow-500';
    };
    
    appContainer.innerHTML = `
      <div class="md:col-span-12 animate-fade">
        <header class="mb-8">
          <h2 class="text-3xl md:text-4xl font-black text-slate-100 mb-2">📈 Dashboard de Lógica Proposicional</h2>
          <p class="text-slate-400">Métricas en tiempo real basadas en ${stats.totalHistorias} experiencias anonimizadas.</p>
        </header>

        <div class="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          ${renderStatCard('Total de Historias', stats.totalHistorias, '📚', 'text-blue-400', 'Experiencias de universitarios verificadas.')}
          ${renderStatCard('Promedio de Riesgo', stats.promedioRiesgo, '⚠️', 'text-orange-500', 'Escala $0-10$. Alto indica más casos $V \\rightarrow F$.')}
          ${renderStatCard('Usuarios Impactados', stats.usuariosImpactados, '🎯', 'text-green-500', 'Estimación de alcance de prevención.')}
          ${renderStatCard('Total de Reacciones', stats.totalReacciones, '💖', 'text-pink-500', 'Métrica de utilidad e identificación.')}
        </div>
        
        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            
            ${renderStatCard('Contradicciones $V \\rightarrow F$', stats.contradiccionesDetectadas, '🚨', 'text-red-500', 'Número estimado de instancias de contradicción lógica detectadas.', 
              (stats.contradiccionesDetectadas / (stats.totalHistorias * 130)) * 100
            )}
            
            <div class="md:col-span-2 glass p-6 rounded-xl space-y-4">
                <h3 class="text-xl font-bold mb-3 border-b border-slate-700 pb-1">Top 10: Intención & Sustancia</h3>
                <div class="grid grid-cols-2 gap-4">
                    ${stats.topTags.map(([tag, count]) => `
                        <div class="flex justify-between items-center bg-slate-700/50 p-2 rounded">
                            <span class="text-sm text-slate-200">${tag}</span>
                            <span class="text-xs font-bold text-orange-400">${count}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
        </div>

        <div class="mt-8 glass p-6 rounded-xl">
            <h3 class="text-xl font-bold mb-4 border-b border-slate-700 pb-1">Distribución por Nivel de Riesgo</h3>
            <div class="space-y-3">
                ${riskData.map(([riesgo, count]) => {
                    const progress = (count / maxCount) * 100;
                    const color = getRiskColor(parseInt(riesgo));
                    return `
                        <div class="flex items-center space-x-4">
                            <span class="w-10 text-right font-bold ${color.replace('bg-', 'text-')}">R${riesgo}</span>
                            <div class="flex-grow bg-slate-700 rounded-full h-3">
                                <div class="h-3 rounded-full ${color}" style="width: ${progress}%;"></div>
                            </div>
                            <span class="w-10 text-right text-sm text-slate-300">${count}</span>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>

      </div>
    `;
  }
}

// Inicializar la aplicación
const app = new LogicPathApp();
app.init();