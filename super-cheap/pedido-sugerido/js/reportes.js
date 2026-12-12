/*
  Lectura de los reportes de SICAR ya convertidos a una matriz (renglones × columnas).
  Encuentra solo el renglón de títulos, reconoce las columnas y saca los artículos,
  saltándose los títulos del reporte de arriba y los totales de abajo.
*/
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./texto.js'));
  else { raiz.PS = raiz.PS || {}; raiz.PS.reportes = fabrica(raiz.PS.texto); }
})(typeof self !== 'undefined' ? self : this, function (texto) {
  'use strict';

  const { normalizarTexto, normalizarClave, aNumero } = texto;

  /*
    Nombres con los que puede venir cada columna, del más confiable al menos confiable.
    Los que empiezan con "=" solo cuentan si el título es exactamente ese; los demás
    también cuentan cuando vienen dentro de un título corto ("Existencia actual").
  */
  const CAMPOS = {
    clave: {
      etiqueta: 'Clave', peso: 2,
      alias: ['clave', 'codigo', 'clave articulo', 'clave del articulo', 'codigo de barras', 'codigo barras',
        'sku', '=cve', '=cod', 'clave alterna', '=id'],
    },
    descripcion: {
      etiqueta: 'Descripción', peso: 3,
      alias: ['descripcion', 'articulo', 'producto', 'descripcion del articulo', 'nombre del articulo',
        '=nombre', '=concepto'],
    },
    existencia: {
      etiqueta: 'Existencia', peso: 3, numerico: true,
      alias: ['existencia', 'existencias', 'existencia actual', '=exist', '=exis', 'stock', '=inventario',
        '=disponible', '=cantidad'],
    },
    minimo: {
      etiqueta: 'Mínimo', peso: 1, numerico: true,
      alias: ['minimo', '=min', 'inv minimo', 'inv min', 'inventario minimo', 'existencia minima', 'stock minimo'],
    },
    maximo: {
      etiqueta: 'Máximo', peso: 1, numerico: true,
      alias: ['maximo', '=max', 'inv maximo', 'inv max', 'inventario maximo', 'existencia maxima', 'stock maximo'],
    },
    precioCompra: {
      etiqueta: 'Precio de compra', peso: 1, numerico: true,
      alias: ['precio de compra', 'precio compra', 'p compra', '=pcompra', '=compra', 'costo', 'costo unitario',
        'ultimo costo', 'costo promedio', 'precio costo'],
    },
    factor: {
      etiqueta: 'Factor', peso: 1, numerico: true,
      alias: ['factor', 'piezas por caja', 'pzas por caja', 'unidades por caja'],
    },
    proveedor: {
      etiqueta: 'Proveedor', peso: 1,
      alias: ['proveedor', '=proveedores', '=prov'],
    },
    departamento: {
      etiqueta: 'Departamento', peso: 1,
      alias: ['departamento', '=depto', '=dpto', '=categoria', '=linea', '=familia'],
    },
    cantidad: {
      etiqueta: 'Cantidad', peso: 3, numerico: true,
      alias: ['cantidad', 'cantidad vendida', '=cant', 'unidades vendidas', 'piezas vendidas', '=vendido',
        '=vendidos', '=unidades', '=piezas', '=pzas'],
    },
  };

  const TIPOS = {
    existencias: {
      campos: ['clave', 'descripcion', 'existencia', 'minimo', 'maximo', 'precioCompra', 'factor', 'proveedor', 'departamento'],
      principal: 'existencia',
    },
    ventas: {
      campos: ['clave', 'descripcion', 'cantidad'],
      principal: 'cantidad',
    },
  };

  const FILAS_PARA_BUSCAR_TITULOS = 60;
  const PALABRAS_MAXIMAS_EN_TITULO = 5;

  function celdaVacia(v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  }

  function textoCelda(v) {
    if (celdaVacia(v) || v instanceof Date) return '';
    return String(v).replace(/\s+/g, ' ').trim();
  }

  /** Letra de columna como en Excel: 0 -> A, 26 -> AA. */
  function letraColumna(indice) {
    let n = indice + 1;
    let letra = '';
    while (n > 0) {
      const resto = (n - 1) % 26;
      letra = String.fromCharCode(65 + resto) + letra;
      n = Math.floor((n - 1) / 26);
    }
    return letra;
  }

  /** Qué tan bien corresponde un título de columna a un campo. 0 = no corresponde. */
  function puntajeDeTitulo(campo, titulo) {
    const alias = CAMPOS[campo].alias;
    const palabras = titulo.split(' ').length;
    let mejor = 0;
    for (let i = 0; i < alias.length; i++) {
      const soloExacto = alias[i].charAt(0) === '=';
      const nombre = soloExacto ? alias[i].slice(1) : alias[i];
      if (titulo === nombre) {
        mejor = Math.max(mejor, 1000 - i);
      } else if (!soloExacto && palabras <= PALABRAS_MAXIMAS_EN_TITULO && (' ' + titulo + ' ').includes(' ' + nombre + ' ')) {
        const sobrantes = palabras - nombre.split(' ').length;
        mejor = Math.max(mejor, 500 - i - sobrantes * 10);
      }
    }
    return mejor;
  }

  /**
   * Reconoce a qué campo corresponde cada columna de un renglón de títulos.
   * @returns {Object<string, number|null>} campo -> índice de columna (o null si no viene)
   */
  function reconocerColumnas(fila, tipo) {
    const campos = TIPOS[tipo].campos;
    const columnas = {};
    campos.forEach((c) => { columnas[c] = null; });
    if (!Array.isArray(fila)) return columnas;

    const candidatos = [];
    fila.forEach((celda, indice) => {
      if (typeof celda !== 'string') return;
      const titulo = normalizarTexto(celda);
      if (!titulo) return;
      campos.forEach((campo) => {
        const puntaje = puntajeDeTitulo(campo, titulo);
        if (puntaje > 0) candidatos.push({ campo, indice, puntaje });
      });
    });
    candidatos.sort((a, b) => b.puntaje - a.puntaje || a.indice - b.indice);

    const usadas = new Set();
    candidatos.forEach((c) => {
      if (columnas[c.campo] !== null || usadas.has(c.indice)) return;
      columnas[c.campo] = c.indice;
      usadas.add(c.indice);
    });
    return columnas;
  }

  /**
   * Busca el renglón de títulos entre los primeros renglones de la hoja.
   * @returns {{fila: number, columnas: object, puntaje: number}|null}
   */
  function detectarEncabezado(matriz, tipo) {
    let mejor = null;
    const limite = Math.min(matriz.length, FILAS_PARA_BUSCAR_TITULOS);
    for (let f = 0; f < limite; f++) {
      const columnas = reconocerColumnas(matriz[f], tipo);
      const reconocidos = Object.keys(columnas).filter((c) => columnas[c] !== null);
      if (reconocidos.length < 2) continue;
      if (columnas.clave === null && columnas.descripcion === null) continue;
      const puntaje = reconocidos.reduce((suma, c) => suma + CAMPOS[c].peso, 0);
      if (!mejor || puntaje > mejor.puntaje) mejor = { fila: f, columnas, puntaje };
    }
    return mejor;
  }

  const MESES = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11 };

  function fechaValida(dia, mes, anio) {
    const a = anio < 100 ? 2000 + anio : anio;
    const ms = Date.UTC(a, mes, dia);
    const d = new Date(ms);
    return d.getUTCDate() === dia && d.getUTCMonth() === mes && a >= 2000 && a <= 2100 ? ms : null;
  }

  /** Fechas escritas en un texto ("Del 05/12/2026 al 11/12/2026", "5 de dic de 2026"). */
  function fechasEnTexto(s) {
    const fechas = [];
    const numerica = /(^|[^\d])(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})(?!\d)/g;
    let m;
    while ((m = numerica.exec(s)) !== null) {
      const ms = fechaValida(Number(m[2]), Number(m[3]) - 1, Number(m[4]));
      if (ms !== null) fechas.push(ms);
    }
    const conMes = /(^|[^\d])(\d{1,2})[\s\/\-.]+(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?[\s\/\-.]+(?:de\s+|del\s+)?(\d{4}|\d{2})(?!\d)/g;
    const plano = texto.sinAcentos(s).toLowerCase();
    while ((m = conMes.exec(plano)) !== null) {
      const ms = fechaValida(Number(m[2]), MESES[m[3]], Number(m[4]));
      if (ms !== null) fechas.push(ms);
    }
    return fechas;
  }

  /**
   * Periodo que dice el reporte en sus títulos: el primer renglón de arriba que trae dos fechas.
   * Es solo informativo, para avisar si el reporte no es de 7 o de 15 días.
   */
  function detectarPeriodo(matriz, filaEncabezado) {
    const DIA = 86400000;
    for (let f = 0; f < filaEncabezado && f < matriz.length; f++) {
      const fila = matriz[f] || [];
      let fechas = [];
      fila.forEach((celda) => {
        if (celda instanceof Date && !Number.isNaN(celda.getTime())) {
          fechas.push(Date.UTC(celda.getUTCFullYear(), celda.getUTCMonth(), celda.getUTCDate()));
        } else if (typeof celda === 'string') {
          fechas = fechas.concat(fechasEnTexto(celda));
        }
      });
      const distintas = Array.from(new Set(fechas)).sort((a, b) => a - b);
      if (distintas.length === 2) {
        const dias = Math.round((distintas[1] - distintas[0]) / DIA) + 1;
        if (dias >= 1 && dias <= 400) return { desde: distintas[0], hasta: distintas[1], dias };
      }
    }
    return null;
  }

  function esRenglonDeTotales(s) {
    const n = normalizarTexto(s);
    return /^(gran )?(sub ?)?total(es)?( general(es)?| de .*| del .*)?$/.test(n) || /^sumas?( total(es)?)?$/.test(n);
  }

  function primerTexto(fila) {
    for (let i = 0; i < fila.length; i++) {
      if (typeof fila[i] === 'string' && fila[i].trim()) return fila[i];
    }
    return '';
  }

  /**
   * Lee un reporte.
   *
   * @param {Array<Array>} matriz           La hoja como renglones × columnas.
   * @param {'existencias'|'ventas'} tipo
   * @param {object} [opciones]
   * @param {number} [opciones.filaEncabezado]  Renglón de títulos elegido a mano (empieza en 0).
   * @param {Object<string, number|null>} [opciones.columnas]  Columnas elegidas a mano por campo.
   */
  function analizarMatriz(matriz, tipo, opciones) {
    const op = opciones || {};
    const definicion = TIPOS[tipo];
    if (!definicion) throw new Error('Tipo de reporte desconocido: ' + tipo);
    const filas = Array.isArray(matriz) ? matriz : [];

    const resultado = {
      tipo, filaEncabezado: null, automatico: true, encabezados: [], columnas: {},
      renglones: [], ignorados: 0, vaciosComoCero: 0, periodo: null, problemas: [], valido: false,
    };
    definicion.campos.forEach((c) => { resultado.columnas[c] = null; });

    const detectado = detectarEncabezado(filas, tipo);
    const filaManual = Number.isInteger(op.filaEncabezado) && op.filaEncabezado >= 0 && op.filaEncabezado < filas.length;
    let fila = null;
    if (filaManual) {
      fila = op.filaEncabezado;
      resultado.automatico = false;
      resultado.columnas = detectado && detectado.fila === fila ? Object.assign({}, detectado.columnas) : reconocerColumnas(filas[fila], tipo);
    } else if (detectado) {
      fila = detectado.fila;
      resultado.columnas = Object.assign({}, detectado.columnas);
    }
    if (fila === null) {
      resultado.problemas.push('No encontré el renglón de títulos. Escribe abajo en qué renglón están los títulos de las columnas.');
      return resultado;
    }
    resultado.filaEncabezado = fila;

    // Columnas disponibles para los menús: todas las que tienen título o datos.
    const ancho = filas.slice(fila, fila + 200).reduce((max, r) => Math.max(max, (r || []).length), 0);
    const titulos = filas[fila] || [];
    for (let i = 0; i < ancho; i++) {
      const titulo = textoCelda(titulos[i]);
      const conDatos = titulo || filas.slice(fila + 1, fila + 40).some((r) => r && !celdaVacia(r[i]));
      if (conDatos) resultado.encabezados.push({ indice: i, letra: letraColumna(i), texto: titulo || '(sin título)' });
    }

    // Correcciones hechas a mano en los menús. Una columna no puede servir a dos campos.
    if (op.columnas) {
      Object.keys(op.columnas).forEach((campo) => {
        if (!(campo in resultado.columnas)) return;
        const indice = op.columnas[campo];
        const valido = Number.isInteger(indice) && indice >= 0;
        if (valido) {
          Object.keys(resultado.columnas).forEach((otro) => {
            if (otro !== campo && resultado.columnas[otro] === indice) resultado.columnas[otro] = null;
          });
        }
        resultado.columnas[campo] = valido ? indice : null;
      });
    }

    const col = resultado.columnas;
    const principal = definicion.principal;
    if (col.clave === null && col.descripcion === null) {
      resultado.problemas.push('Falta elegir la columna de Clave o la de Descripción.');
    }
    if (col[principal] === null) {
      resultado.problemas.push('Falta elegir la columna de ' + CAMPOS[principal].etiqueta + '.');
    }
    resultado.periodo = detectarPeriodo(filas, fila);
    if (resultado.problemas.length) return resultado;

    const tituloClave = col.clave !== null ? normalizarTexto(titulos[col.clave]) : null;
    const tituloDescripcion = col.descripcion !== null ? normalizarTexto(titulos[col.descripcion]) : null;
    const numericos = definicion.campos.filter((c) => CAMPOS[c].numerico && c !== principal);

    for (let f = fila + 1; f < filas.length; f++) {
      const r = filas[f] || [];
      if (r.every(celdaVacia)) continue;

      const clave = col.clave !== null ? normalizarClave(r[col.clave]) : '';
      const descripcion = col.descripcion !== null ? textoCelda(r[col.descripcion]) : '';
      if (!clave && !descripcion) { resultado.ignorados++; continue; }

      // Un renglón de totales no trae clave de artículo.
      const sinClaveDeArticulo = !clave || esRenglonDeTotales(clave);
      if (sinClaveDeArticulo && (esRenglonDeTotales(clave) || esRenglonDeTotales(descripcion) || esRenglonDeTotales(primerTexto(r)))) {
        resultado.ignorados++;
        continue;
      }
      // Títulos repetidos en cada salto de página.
      if ((tituloClave && normalizarTexto(clave) === tituloClave) || (tituloDescripcion && normalizarTexto(descripcion) === tituloDescripcion)) {
        resultado.ignorados++;
        continue;
      }

      let valor = aNumero(r[col[principal]]);
      if (valor === null) {
        if (clave && descripcion && celdaVacia(r[col[principal]])) {
          valor = 0;
          resultado.vaciosComoCero++;
        } else {
          resultado.ignorados++;
          continue;
        }
      }

      const renglon = { fila: f + 1, clave, descripcion };
      renglon[principal] = valor;
      numericos.forEach((c) => { renglon[c] = col[c] !== null ? aNumero(r[col[c]]) : null; });
      if (tipo === 'existencias') {
        renglon.proveedor = col.proveedor !== null ? textoCelda(r[col.proveedor]) : '';
        renglon.departamento = col.departamento !== null ? textoCelda(r[col.departamento]) : '';
      }
      resultado.renglones.push(renglon);
    }

    if (!resultado.renglones.length) {
      resultado.problemas.push('No encontré artículos debajo del renglón de títulos. Revisa el renglón y las columnas.');
      return resultado;
    }
    resultado.valido = true;
    return resultado;
  }

  /** Convierte una hoja de SheetJS en matriz, conservando la numeración de renglones de Excel. */
  function matrizDeHoja(XLSX, hoja) {
    if (!hoja || !hoja['!ref']) return [];
    const rango = XLSX.utils.decode_range(hoja['!ref']);
    rango.s.r = 0;
    rango.s.c = 0;
    return XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true, defval: null, blankrows: true, range: rango });
  }

  const RENGLONES_MAXIMOS = 60000;

  /**
   * Abre un archivo de Excel (.xlsx, .xls o .csv) y elige la hoja donde está el reporte.
   * @param {object} XLSX  La librería SheetJS.
   * @param {ArrayBuffer|Uint8Array} datos  Contenido del archivo.
   * @returns {{hoja: string, hojas: string[], matriz: Array<Array>, recortado: boolean}}
   */
  function leerLibro(XLSX, datos, tipo) {
    const libro = XLSX.read(datos, { type: 'array', cellDates: true, sheetRows: RENGLONES_MAXIMOS });
    let mejor = null;
    libro.SheetNames.forEach((nombre) => {
      const hoja = libro.Sheets[nombre];
      const matriz = matrizDeHoja(XLSX, hoja);
      const encabezado = detectarEncabezado(matriz, tipo);
      const puntaje = encabezado ? encabezado.puntaje : -1;
      if (!mejor || puntaje > mejor.puntaje) {
        mejor = { hoja: nombre, matriz, puntaje, recortado: Boolean(hoja && hoja['!fullref'] && hoja['!fullref'] !== hoja['!ref']) };
      }
    });
    if (!mejor) return { hoja: '', hojas: [], matriz: [], recortado: false };
    return { hoja: mejor.hoja, hojas: libro.SheetNames.slice(), matriz: mejor.matriz, recortado: mejor.recortado };
  }

  return {
    CAMPOS, TIPOS, RENGLONES_MAXIMOS,
    letraColumna, reconocerColumnas, detectarEncabezado, detectarPeriodo, analizarMatriz,
    matrizDeHoja, leerLibro,
  };
});
