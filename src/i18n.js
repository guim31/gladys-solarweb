// -----------------------------------------------------------------------------
// Every text the code shows to the user, in the four languages of the Gladys
// interface (en, fr, de, es). German says "du", Spanish says "usted".
// test/i18n.test.js checks that each one exists in all four, is not empty
// and fits where it is shown, and that no other source file writes a text.
//
// Names shared with the local Fronius integration (guim31/gladys-fronius), so
// both read the same in Gladys. Vocabulary of the Gladys interface: Netzbezug
// / Einspeisung, Eigenverbrauch, Ladestand; importación / exportación de la
// red, autoconsumo, nivel de carga. Brand and product names are not
// translated.
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

/** The text of one language, English when it is missing. */
export function pick(text, language) {
  return text[language] ?? text.en;
}

/** A multi-language object built by one function per language. */
export function localize(build) {
  return Object.fromEntries(LANGUAGES.map((language) => [language, build(language)]));
}

/** Decimal number in the conventions of a language, without thousands separator. */
export function formatNumber(value, digits, language) {
  const text = Number(value).toFixed(digits);
  return language === 'en' ? text : text.replace('.', ',');
}

// --- Device and feature names (frozen by Gladys when the device is created) ---

export const DEVICE_NAMES = {
  system: {
    en: 'Solar.web system',
    fr: 'Installation Solar.web',
    de: 'Solar.web-Anlage',
    es: 'Instalación Solar.web',
  },
};

export const FEATURE_NAMES = {
  pvPower: {
    en: 'Solar production',
    fr: 'Production solaire',
    de: 'Solarproduktion',
    es: 'Producción solar',
  },
  homePower: {
    en: 'House consumption',
    fr: 'Consommation de la maison',
    de: 'Hausverbrauch',
    es: 'Consumo de la casa',
  },
  gridImport: {
    en: 'Grid import',
    fr: 'Soutirage du réseau',
    de: 'Netzbezug',
    es: 'Importación de la red',
  },
  gridExport: {
    en: 'Grid export',
    fr: 'Injection dans le réseau',
    de: 'Netzeinspeisung',
    es: 'Exportación a la red',
  },
  batteryLevel: {
    en: 'Battery charge level',
    fr: 'Niveau de charge de la batterie',
    de: 'Ladestand der Batterie',
    es: 'Nivel de carga de la batería',
  },
  batteryCharge: {
    en: 'Battery charging',
    fr: 'Charge de la batterie',
    de: 'Batterieladung',
    es: 'Carga de la batería',
  },
  batteryDischarge: {
    en: 'Battery discharging',
    fr: 'Décharge de la batterie',
    de: 'Batterieentladung',
    es: 'Descarga de la batería',
  },
  productionToday: {
    en: 'Production today',
    fr: 'Production du jour',
    de: 'Produktion heute',
    es: 'Producción de hoy',
  },
  productionMonth: {
    en: 'Production this month',
    fr: 'Production du mois',
    de: 'Produktion diesen Monat',
    es: 'Producción del mes',
  },
  productionYear: {
    en: 'Production this year',
    fr: "Production de l'année",
    de: 'Produktion dieses Jahr',
    es: 'Producción del año',
  },
  selfConsumptionToday: {
    en: 'Self-consumption today',
    fr: 'Autoconsommation du jour',
    de: 'Eigenverbrauch heute',
    es: 'Autoconsumo de hoy',
  },
  lastError: {
    en: 'Last error message',
    fr: "Dernier message d'erreur",
    de: 'Letzte Fehlermeldung',
    es: 'Último mensaje de error',
  },
};

// --- Text states --------------------------------------------------------------

export const ERROR_TEXTS = {
  none: {
    en: 'No error message',
    fr: "Aucun message d'erreur",
    de: 'Keine Fehlermeldung',
    es: 'Ningún mensaje de error',
  },
  code: (code) => ({
    en: `Code ${code}`,
    fr: `Code ${code}`,
    de: `Code ${code}`,
    es: `Código ${code}`,
  }),
};

// battMode of the power flow (Swagger enum). A mode missing here is shown as
// the API sends it.
export const BATTERY_MODES = {
  normal: { en: 'Normal', fr: 'Normal', de: 'Normal', es: 'Normal' },
  disabled: { en: 'Disabled', fr: 'Désactivée', de: 'Deaktiviert', es: 'Desactivada' },
  suspended: { en: 'Suspended', fr: 'Suspendue', de: 'Pausiert', es: 'Suspendida' },
  batteryfull: { en: 'Full', fr: 'Pleine', de: 'Voll', es: 'Llena' },
  nearlydepleted: { en: 'Nearly empty', fr: 'Presque vide', de: 'Fast leer', es: 'Casi vacía' },
  calibrate: { en: 'Calibrating', fr: 'Calibrage', de: 'Kalibrierung', es: 'Calibrando' },
  servicemode: { en: 'Service', fr: 'Maintenance', de: 'Wartung', es: 'Mantenimiento' },
  chargeboost: {
    en: 'Forced charge',
    fr: 'Charge forcée',
    de: 'Zwangsladung',
    es: 'Carga forzada',
  },
  forcedstandby: { en: 'Standby', fr: 'Veille', de: 'Standby', es: 'En espera' },
};

// --- Dashboard widget -------------------------------------------------------------

// Tile labels and status labels: 24 characters at most (SDK bound).
export const WIDGET_TEXT = {
  solar: { en: 'Solar', fr: 'Solaire', de: 'Solar', es: 'Solar' },
  house: { en: 'House', fr: 'Maison', de: 'Haus', es: 'Casa' },
  fromGrid: { en: 'From the grid', fr: 'Soutirage', de: 'Netzbezug', es: 'De la red' },
  toGrid: { en: 'To the grid', fr: 'Injection', de: 'Einspeisung', es: 'A la red' },
  battery: { en: 'Battery', fr: 'Batterie', de: 'Batterie', es: 'Batería' },
  today: { en: 'Today', fr: "Aujourd'hui", de: 'Heute', es: 'Hoy' },
  system: { en: 'Solar.web', fr: 'Solar.web', de: 'Solar.web', es: 'Solar.web' },
  online: { en: 'Online', fr: 'En ligne', de: 'Online', es: 'En línea' },
  offline: { en: 'Offline', fr: 'Hors ligne', de: 'Offline', es: 'Sin conexión' },
  selfConsumption: {
    en: 'Self-consumption',
    fr: 'Autoconsommation',
    de: 'Eigenverbrauch',
    es: 'Autoconsumo',
  },
  autonomy: { en: 'Self-sufficiency', fr: 'Autonomie', de: 'Autarkie', es: 'Autosuficiencia' },
  batteryMode: { en: 'Battery', fr: 'Batterie', de: 'Batterie', es: 'Batería' },
  thisMonth: { en: 'This month', fr: 'Ce mois-ci', de: 'Diesen Monat', es: 'Este mes' },
  thisYear: { en: 'This year', fr: 'Cette année', de: 'Dieses Jahr', es: 'Este año' },
  lastError: { en: 'Last error', fr: 'Dernière erreur', de: 'Letzter Fehler', es: 'Último error' },
  updated: { en: 'Measured at', fr: 'Mesuré à', de: 'Gemessen um', es: 'Medido a las' },
  chartTitle: {
    en: 'Production and consumption',
    fr: 'Production et consommation',
    de: 'Produktion und Verbrauch',
    es: 'Producción y consumo',
  },
};

// Sentences of the widget when there is nothing to show (body text, 300 max).
export const WIDGET_MESSAGES = {
  notConfigured: {
    en: 'Enter your Solar.web Query API access key in the configuration of the integration.',
    fr: "Saisissez votre clé d'accès Solar.web Query API dans la configuration de l'intégration.",
    de: 'Gib deinen Zugangsschlüssel der Solar.web Query API in der Konfiguration der Integration ein.',
    es: 'Introduzca su clave de acceso de Solar.web Query API en la configuración de la integración.',
  },
  noData: {
    en: 'No reading from Solar.web yet: check the connection status in the configuration of the integration.',
    fr: "Aucune mesure de Solar.web pour l'instant : vérifiez l'état de la connexion dans la configuration de l'intégration.",
    de: 'Noch keine Messwerte von Solar.web: Prüfe den Verbindungsstatus in der Konfiguration der Integration.',
    es: 'Todavía no hay mediciones de Solar.web: compruebe el estado de la conexión en la configuración de la integración.',
  },
  addDevice: {
    en: 'Add a PV system from the Discovery tab of the integration to see it here.',
    fr: "Ajoutez une installation depuis l'onglet Découverte de l'intégration pour la voir ici.",
    de: 'Füge eine Anlage über den Tab „Entdecken“ der Integration hinzu, um sie hier zu sehen.',
    es: 'Añada una instalación desde la pestaña Descubrir de la integración para verla aquí.',
  },
  unknownSystem: {
    en: 'This PV system is no longer followed: choose another one in the widget settings.',
    fr: "Cette installation n'est plus suivie : choisissez-en une autre dans les réglages du widget.",
    de: 'Diese Anlage wird nicht mehr verfolgt: Wähle eine andere in den Widget-Einstellungen.',
    es: 'Esta instalación ya no se sigue: elija otra en los ajustes del widget.',
  },
};

// --- Connection status and action messages --------------------------------------

export const MESSAGES = {
  notConfigured: {
    en: 'Enter the AccessKeyId and AccessKeyValue of your Solar.web Query API key.',
    fr: 'Saisissez les AccessKeyId et AccessKeyValue de votre clé Solar.web Query API.',
    de: 'Gib AccessKeyId und AccessKeyValue deines Solar.web-Query-API-Schlüssels ein.',
    es: 'Introduzca el AccessKeyId y el AccessKeyValue de su clave de Solar.web Query API.',
  },
  invalidKey: {
    en: 'Solar.web refused the access key (HTTP 401): check the AccessKeyId and AccessKeyValue, and that the key was not revoked in your Solar.web settings.',
    fr: "Solar.web a refusé la clé d'accès (HTTP 401) : vérifiez AccessKeyId et AccessKeyValue, et que la clé n'a pas été révoquée dans vos réglages Solar.web.",
    de: 'Solar.web hat den Zugangsschlüssel abgelehnt (HTTP 401): Prüfe AccessKeyId und AccessKeyValue und ob der Schlüssel in deinen Solar.web-Einstellungen widerrufen wurde.',
    es: 'Solar.web ha rechazado la clave de acceso (HTTP 401): compruebe el AccessKeyId y el AccessKeyValue, y que la clave no se haya revocado en sus ajustes de Solar.web.',
  },
  forbidden: {
    en: 'Solar.web accepted the key but refuses the list of PV systems (HTTP 403): check that your Query API access is active.',
    fr: 'Solar.web accepte la clé mais refuse la liste des installations (HTTP 403) : vérifiez que votre accès Query API est actif.',
    de: 'Solar.web akzeptiert den Schlüssel, verweigert aber die Liste der Anlagen (HTTP 403): Prüfe, ob dein Query-API-Zugang aktiv ist.',
    es: 'Solar.web acepta la clave pero rechaza la lista de instalaciones (HTTP 403): compruebe que su acceso a Query API esté activo.',
  },
  rateLimited: (minutes) => ({
    en: `Solar.web limits the number of requests (HTTP 429): the integration pauses for ${minutes} min.`,
    fr: `Solar.web limite le nombre de requêtes (HTTP 429) : l'intégration fait une pause de ${minutes} min.`,
    de: `Solar.web begrenzt die Anzahl der Anfragen (HTTP 429): Die Integration pausiert ${minutes} Min.`,
    es: `Solar.web limita el número de solicitudes (HTTP 429): la integración hace una pausa de ${minutes} min.`,
  }),
  unreachable: (reason) => ({
    en: `Solar.web does not answer (${reason}). The integration tries again at the next refresh.`,
    fr: `Solar.web ne répond pas (${reason}). L'intégration réessaie au prochain rafraîchissement.`,
    de: `Solar.web antwortet nicht (${reason}). Die Integration versucht es bei der nächsten Aktualisierung erneut.`,
    es: `Solar.web no responde (${reason}). La integración lo intentará de nuevo en la próxima actualización.`,
  }),
  noSystem: {
    en: 'The key works, but no PV system is linked to it, or none of the followed IDs belongs to it.',
    fr: "La clé fonctionne, mais aucune installation n'y est liée, ou aucun des identifiants suivis ne lui appartient.",
    de: 'Der Schlüssel funktioniert, aber ihm ist keine Anlage zugeordnet, oder keine der verfolgten IDs gehört dazu.',
    es: 'La clave funciona, pero no tiene ninguna instalación vinculada, o ninguno de los identificadores seguidos le pertenece.',
  },
  publishFailed: (reason) => ({
    en: `Solar.web answers, but Gladys refused the devices (${reason}).`,
    fr: `Solar.web répond, mais Gladys a refusé les appareils (${reason}).`,
    de: `Solar.web antwortet, aber Gladys hat die Geräte abgelehnt (${reason}).`,
    es: `Solar.web responde, pero Gladys ha rechazado los dispositivos (${reason}).`,
  }),
  found: ({ count, names, missing }) => {
    const extra = missing > 0;
    return {
      en: `Connected to Solar.web. PV systems followed: ${count} (${names}).${extra ? ` IDs not found for this key: ${missing}.` : ''} The devices are in the Discovery tab.`,
      fr: `Connecté à Solar.web. Installations suivies : ${count} (${names}).${extra ? ` Identifiants introuvables pour cette clé : ${missing}.` : ''} Les appareils sont dans l'onglet Découverte.`,
      de: `Mit Solar.web verbunden. Verfolgte Anlagen: ${count} (${names}).${extra ? ` Für diesen Schlüssel nicht gefundene IDs: ${missing}.` : ''} Die Geräte findest du im Tab „Entdecken“.`,
      es: `Conectado a Solar.web. Instalaciones seguidas: ${count} (${names}).${extra ? ` Identificadores no encontrados para esta clave: ${missing}.` : ''} Los dispositivos están en la pestaña Descubrir.`,
    };
  },
};
