(() => {
  const defaultLocation = { name: "Cork, Ireland", lat: 51.8985, lon: -8.4756 };
  const storageKey = "aeroam-settings-v1";
  const historyKey = "aeroam-track-history-v1";
  const defaults = { theme: "amoled", accent: "#8da8ff", autoAccent: true, startupPage: "standby", clockFormat: "24", clockStyle: "modern", weather: true, sun: true, labels: true, airports: true, radio: true, nowPlaying: true, detailed: true, standby: true, routeTrail: false, trackAircraft: false, focusFlight: false, focusFlightFrom: "", focusFlightTo: "", focusFlightRegion: "", quizPlayerCount: 1, quizSameQuestion: true, quizTimer: false, quizTimeLimit: 20, quizDifficulty: "medium", quizNames: [], focusWork: 25, focusBreak: 5, focusSessions: 4, focusMode: "work", focusRemaining: 1500, focusCompleted: 0, location: defaultLocation };
  const loadSettings = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
      return { ...defaults, ...saved, startupPage: ["standby", "map-page", "fullscreen-map", "traffic-page", "focus-page", "library-page", "log-page", "ar-page", "tools-page", "games-page", "incidents-page", "statistics-page", "about-page"].includes(saved.startupPage) ? saved.startupPage : defaults.startupPage, location: saved.location || defaultLocation };
    } catch (error) {
      console.error("Could not read AeroAM settings.", error);
      return { ...defaults };
    }
  };
  let settings = loadSettings();
  settings.standby = true;
  if (!Array.isArray(settings.quizNames)) settings.quizNames = [];
  if (settings.clockStyle === "cockpit") settings.clockStyle = "accent";
  if (!["modern", "mono", "serif", "digital", "accent", "soft"].includes(settings.clockStyle)) settings.clockStyle = "modern";
  let map;
  let currentMapTheme = "";
  const airportMarkers = [];
  let aircraft = [];
  let selectedIcao = "";
  let requestController;
  let trafficMetadataBusy = false;
  let refreshTimer;
  let refreshDebounceTimer;
  let retryTimer;
  let nextAircraftRefreshAt = 0;
  let lastAircraftRefreshAt = 0;
  let airportUpdateTimer;
  let lastAirportRequestAt = 0;
  let airportRequestController;
  let airportsInView = [];
  let radioStations = [];
  const quizPlayers = [];
  let quizRoundAirports = [];
  let quizPlayerIndex = 0;
  let quizTimer;
  let quizSeconds = 20;
  const aviationStockGame = {
    companyId: "boeing", company: null, dataType: "", sourceLabel: "",
    prices: [], history: [], nextPrice: null, score: 0, rounds: 0,
    startIndex: -1, revealed: false, loading: false, loaded: false, message: "", requestId: 0
  };
  const aviationStockWindowSize = 32;
  let aviationStockController;
  let flightGameFrame = 0;
  const flightGame = { status: "ready", score: 0, y: 0, velocity: 0, pipes: [], width: 0, height: 0, lastTimestamp: 0 };
  const flightGameParty = { session: null, pollTimer: 0, pollBackoff: 0, syncQueue: Promise.resolve() };
  const flightGamePartyPollIntervalMs = 1200;
  const aircraftIconPath = "M21.5 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13.5 19v-5.5z";
  const flightGamePlanePath = new Path2D(aircraftIconPath);
  const collisionAchievementKey = "aeroam-collision-achievements-v1";
  const collisionPollIntervalMs = 100;
  const collisionWorldSpanMeters = 12_000;
  const atcWorldSize = 1000;
  const atcWorldSpanMeters = 30_000;
  const atcMapZooms = { airport: 14, approach: 10.8, area: 8.8 };
  const collisionAchievementDefinitions = [
    { id: "first-flight", title: "First flight", detail: "Join your first aircraft collision game." },
    { id: "first-impact", title: "First impact", detail: "Score your first collision point." },
    { id: "ten-points", title: "Ace pilot", detail: "Reach 10 points in one game." }
  ];
  let collisionAchievementsUnlocked = new Set(readLocalList(collisionAchievementKey)
    .filter((id) => collisionAchievementDefinitions.some((achievement) => achievement.id === id)));
  let collisionSession = null;
  let atcSession = null;
  let collisionPollTimer;
  let collisionPollInFlight = false;
  let collisionPollPending = false;
  let collisionPollBackoff = 0;
  let collisionAnimationFrame;
  let collisionPositionFrame;
  let collisionPrediction;
  let collisionMouseTarget;
  let collisionLastSnapshotAt = 0;
  let collisionMapHome;
  let collisionMapPreviousCamera;
  let collisionLastScore = 0;
  let collisionScoreFeedbackTimer;
  let collisionScoreboardSignature = "";
  let atcPollTimer;
  let atcPollInFlight = false;
  let atcPollBackoff = 0;
  let atcStopwatchTimer;
  let atcAirportSearchTimer;
  let atcAirportRequestController;
  let atcSelectedAirport = null;
  let atcSelectedAircraftId = "";
  let atcScoreboardSignature = "";
  let atcMapView = "approach";
  let atcAirportMarker;
  const collisionMarkers = new Map();
  const atcMarkers = new Map();
  const collisionHeldDirections = new Set();
  let currentQuizMode = "icao";
  let quizPendingScores = [];
  let weatherData = null;
  let incidentReports = [];
  let incidentSort = "time";
  let stravaActivities = [];
  let nowPlayingTitle = "";
  let nowPlayingKind = "";
  let nowPlayingAlternate = false;
  let nowPlayingRotationTimer;
  const playingMedia = new Map();
  let spotifyIframeApi;
  let spotifyUri = "";
  let spotifyController;
  let focusInterval;
  let lastFocusSave = 0;
  let focusDeadline = 0;
  let focusRunning = false;
  let focusPreparing = false;
  let focusFlightRoute = null;
  let focusFlightStartedAt = 0;
  let focusFlightElapsedMs = 0;
  let focusFlightDurationMs = 0;
  let focusFlightProgressTimer;
  let focusRemaining = Number(settings.focusRemaining) || Number(settings.focusWork) * 60;
  let focusMode = settings.focusMode || "work";
  let flightLogEditId = "";
  let logPeriod = "lifetime";
  let arStream;
  let arHeading = 0;
  let arOrientationListening = false;
  let locationSelectionVersion = 0;
  let replayMarker;
  let replayActiveIcao = "";
  let replayOverlayHidden = false;
  let replayContextClickAt = 0;
  let aircraftTrail = loadTrackHistory();
  let lastTrailSave = 0;
  let sortKey = "callsign";
  let sortAscending = true;
  let searchTimer;
  let accountAvailable = false;
  let accountUser = null;
  let accountHydrating = false;
  let accountDataVersion = 0;
  let appReady = false;
  let accountSyncTimer;
  let lastAnalyticsPage = "";
  let adminPassword = "";
  let sharedFlightHandled = false;
  const sharedFlightQuery = new URLSearchParams(location.search);
  const sharedFlightIcao = sharedFlightQuery.get("flight")?.trim().toUpperCase() || "";
  const collisionInviteCode = sharedFlightQuery.get("collisionRoom")?.trim().toUpperCase() || "";
  const atcInviteCode = sharedFlightQuery.get("atcRoom")?.trim().toUpperCase() || "";
  const gapInviteCode = sharedFlightQuery.get("gapRoom")?.trim().toUpperCase() || "";
  const sharedFlightLat = Number(sharedFlightQuery.get("lat"));
  const sharedFlightLon = Number(sharedFlightQuery.get("lon"));
  const sharedFlightCenter = sharedFlightQuery.has("lat") && sharedFlightQuery.has("lon") &&
    Number.isFinite(sharedFlightLat) && sharedFlightLat >= -90 && sharedFlightLat <= 90 &&
    Number.isFinite(sharedFlightLon) && sharedFlightLon >= -180 && sharedFlightLon <= 180
    ? [sharedFlightLon, sharedFlightLat] : null;
  const markers = new Map();
  const markerAnimations = new Map();
  const aircraftDetailsCache = new Map();
  const aircraftDetailsAttempted = new Set();
  const airlineNames = {
    ACA: "Air Canada", AFR: "Air France", AAL: "American Airlines", BAW: "British Airways",
    DAL: "Delta Air Lines", DLH: "Lufthansa", EIN: "Aer Lingus", ETD: "Etihad Airways",
    EZY: "easyJet", KLM: "KLM", QTR: "Qatar Airways", RYR: "Ryanair", TOM: "TUI Airways",
    UAE: "Emirates", UAL: "United Airlines", UPS: "UPS"
  };
  const aircraftCategories = { 2: "Light", 3: "Small", 4: "Large", 5: "High performance", 6: "Heavy", 7: "High performance", 8: "Rotorcraft", 9: "Glider", 10: "Lighter-than-air", 11: "Skydiver", 12: "Ultralight", 13: "UAV", 14: "Space vehicle", 15: "Emergency vehicle" };
  const quizAirports = [
    { name:"Dublin Airport",country:"Ireland",icao:"EIDW",iata:"DUB",airline:"Aer Lingus",lat:53.4264,lon:-6.2499,difficulty:"major" },
    { name:"London Heathrow Airport",country:"United Kingdom",icao:"EGLL",iata:"LHR",airline:"British Airways",lat:51.47,lon:-.4543,difficulty:"major" },
    { name:"Amsterdam Airport Schiphol",country:"Netherlands",icao:"EHAM",iata:"AMS",airline:"KLM",lat:52.3086,lon:4.7639,difficulty:"major" },
    { name:"Charles de Gaulle Airport",country:"France",icao:"LFPG",iata:"CDG",airline:"Air France",lat:49.0097,lon:2.5479,difficulty:"major" },
    { name:"Frankfurt Airport",country:"Germany",icao:"EDDF",iata:"FRA",airline:"Lufthansa",lat:50.0379,lon:8.5622,difficulty:"major" },
    { name:"John F. Kennedy International",country:"United States",icao:"KJFK",iata:"JFK",airline:"American Airlines",lat:40.6413,lon:-73.7781,difficulty:"major" },
    { name:"Dubai International",country:"United Arab Emirates",icao:"OMDB",iata:"DXB",airline:"Emirates",lat:25.2532,lon:55.3657,difficulty:"major" },
    { name:"Tokyo Haneda",country:"Japan",icao:"RJTT",iata:"HND",airline:"All Nippon Airways",lat:35.5494,lon:139.7798,difficulty:"major" },
    { name:"Los Angeles International",country:"United States",icao:"KLAX",iata:"LAX",airline:"American Airlines",lat:33.9416,lon:-118.4085,difficulty:"major" },
    { name:"Singapore Changi",country:"Singapore",icao:"WSSS",iata:"SIN",airline:"Singapore Airlines",lat:1.3644,lon:103.9915,difficulty:"major" },
    { name:"Istanbul Airport",country:"Türkiye",icao:"LTFM",iata:"IST",airline:"Turkish Airlines",lat:41.2753,lon:28.7519,difficulty:"major" },
    { name:"Sydney Kingsford Smith",country:"Australia",icao:"YSSY",iata:"SYD",airline:"Qantas",lat:-33.9399,lon:151.1753,difficulty:"major" },
    { name:"Cork Airport",country:"Ireland",icao:"EICK",iata:"ORK",airline:"Aer Lingus",lat:51.8413,lon:-8.4911,difficulty:"common" },
    { name:"Manchester Airport",country:"United Kingdom",icao:"EGCC",iata:"MAN",airline:"easyJet",lat:53.3537,lon:-2.275,difficulty:"common" },
    { name:"Barcelona–El Prat Airport",country:"Spain",icao:"LEBL",iata:"BCN",airline:"Vueling",lat:41.2974,lon:2.0833,difficulty:"common" },
    { name:"Toronto Pearson",country:"Canada",icao:"CYYZ",iata:"YYZ",airline:"Air Canada",lat:43.6777,lon:-79.6248,difficulty:"common" },
    { name:"San Francisco International",country:"United States",icao:"KSFO",iata:"SFO",airline:"United Airlines",lat:37.6213,lon:-122.379,difficulty:"common" },
    { name:"Doha Hamad International",country:"Qatar",icao:"OTHH",iata:"DOH",airline:"Qatar Airways",lat:25.2731,lon:51.6081,difficulty:"common" },
    { name:"Auckland Airport",country:"New Zealand",icao:"NZAA",iata:"AKL",airline:"Air New Zealand",lat:-37.0082,lon:174.785,difficulty:"common" },
    { name:"São Paulo–Guarulhos",country:"Brazil",icao:"SBGR",iata:"GRU",airline:"LATAM Brasil",lat:-23.4356,lon:-46.4731,difficulty:"common" },
    { name:"Keflavík International",country:"Iceland",icao:"BIKF",iata:"KEF",airline:"Icelandair",lat:63.985,lon:-22.6056,difficulty:"common" },
    { name:"Belfast City Airport",country:"United Kingdom",icao:"EGAC",iata:"BHD",airline:"Aer Lingus",lat:54.6181,lon:-5.8725,difficulty:"common" },
    { name:"Marrakesh Menara Airport",country:"Morocco",icao:"GMMX",iata:"RAK",airline:"Royal Air Maroc",lat:31.6069,lon:-8.0363,difficulty:"obscure" },
    { name:"Inverness Airport",country:"United Kingdom",icao:"EGPE",iata:"INV",airline:"Loganair",lat:57.5425,lon:-4.0475,difficulty:"obscure" },
    { name:"Narsarsuaq Airport",country:"Greenland",icao:"BGBW",iata:"UAK",airline:"Air Greenland",lat:61.1605,lon:-45.4259,difficulty:"obscure" },
    { name:"Svalbard Airport",country:"Norway",icao:"ENSB",iata:"LYR",airline:"Scandinavian Airlines",lat:78.2461,lon:15.4656,difficulty:"obscure" },
    { name:"Rarotonga International",country:"Cook Islands",icao:"NCRG",iata:"RAR",airline:"Air Rarotonga",lat:-21.2027,lon:-159.806,difficulty:"obscure" },
    { name:"Juancho E. Yrausquin Airport",country:"Caribbean Netherlands",icao:"TNCS",iata:"SAB",airline:"Winair",lat:17.645,lon:-63.2205,difficulty:"obscure" },
    { name:"Donegal Airport",country:"Ireland",icao:"EIDL",iata:"CFN",airline:"Aer Lingus Regional",lat:55.0442,lon:-8.341,difficulty:"obscure" },
    { name:"Paro International Airport",country:"Bhutan",icao:"VQPR",iata:"PBH",airline:"Drukair",lat:27.4032,lon:89.4246,difficulty:"obscure" },
    { name:"Tenzing-Hillary Airport",country:"Nepal",icao:"VNLK",iata:"LUA",airline:"Tara Air",lat:27.6878,lon:86.7314,difficulty:"obscure" },
    { name:"Barra Airport",country:"United Kingdom",icao:"EGPR",iata:"BRR",airline:"Loganair",lat:57.0228,lon:-7.4431,difficulty:"obscure" }
  ];
  let airportQuestionPool = quizAirports;
  const aircraftLibrary = [
    { type:"A320",model:"A320-200",manufacturer:"Airbus",engines:"2 × CFM56-5B / IAE V2500",power:"~24,000–33,000 lbf thrust each",range:"6,150 km",cruise:"Mach 0.78",mtow:"78,000 kg",empty:"42,600 kg",seats:"140–180",dimensions:"37.57 m length · 35.8 m span",first:"1987",operators:"easyJet, Lufthansa, Wizz Air, JetBlue" },
    { type:"A20N",model:"A320neo",manufacturer:"Airbus",engines:"2 × LEAP-1A / PW1100G-JM",power:"~24,000–35,000 lbf thrust each",range:"6,300 km",cruise:"Mach 0.78",mtow:"79,000 kg",empty:"44,300 kg",seats:"150–194",dimensions:"37.57 m length · 35.8 m span",first:"2014",operators:"Lufthansa, IndiGo, easyJet" },
    { type:"A321",model:"A321-200",manufacturer:"Airbus",engines:"2 × CFM56-5B / IAE V2500",power:"~30,000–33,000 lbf thrust each",range:"5,950 km",cruise:"Mach 0.78",mtow:"93,500 kg",empty:"48,500 kg",seats:"185–220",dimensions:"44.51 m length · 35.8 m span",first:"1993",operators:"Wizz Air, American Airlines, Lufthansa" },
    { type:"A21N",model:"A321neo / LR",manufacturer:"Airbus",engines:"2 × LEAP-1A / PW1100G-JM",power:"~32,000–35,000 lbf thrust each",range:"7,400 km (LR)",cruise:"Mach 0.78",mtow:"97,000 kg",empty:"50,100 kg",seats:"180–244",dimensions:"44.51 m length · 35.8 m span",first:"2016",operators:"Wizz Air, Aer Lingus, JetBlue" },
    { type:"A332",model:"A330-200",manufacturer:"Airbus",engines:"2 × Rolls-Royce Trent 700 / GE CF6",power:"~68,000–72,000 lbf thrust each",range:"13,450 km",cruise:"Mach 0.82",mtow:"242,000 kg",empty:"120,600 kg",seats:"220–260",dimensions:"58.82 m length · 60.3 m span",first:"1997",operators:"Delta Air Lines, Turkish Airlines" },
    { type:"A333",model:"A330-300",manufacturer:"Airbus",engines:"2 × Rolls-Royce Trent 700 / GE CF6",power:"~68,000–72,000 lbf thrust each",range:"11,750 km",cruise:"Mach 0.82",mtow:"242,000 kg",empty:"124,500 kg",seats:"250–300",dimensions:"63.66 m length · 60.3 m span",first:"1992",operators:"Cathay Pacific, Delta Air Lines" },
    { type:"A359",model:"A350-900",manufacturer:"Airbus",engines:"2 × Rolls-Royce Trent XWB-84",power:"84,000 lbf thrust each",range:"15,000 km",cruise:"Mach 0.85",mtow:"280,000 kg",empty:"142,400 kg",seats:"300–350",dimensions:"66.8 m length · 64.75 m span",first:"2013",operators:"Singapore Airlines, Qatar Airways, Finnair" },
    { type:"A388",model:"A380-800",manufacturer:"Airbus",engines:"4 × Trent 900 / GP7200",power:"70,000–81,000 lbf thrust each",range:"14,800 km",cruise:"Mach 0.85",mtow:"575,000 kg",empty:"276,800 kg",seats:"485–615",dimensions:"72.7 m length · 79.75 m span",first:"2005",operators:"Emirates, Singapore Airlines, Qantas" },
    { type:"B737",model:"737-800",manufacturer:"Boeing",engines:"2 × CFM56-7B",power:"24,200–27,300 lbf thrust each",range:"5,765 km",cruise:"Mach 0.785",mtow:"79,000 kg",empty:"41,145 kg",seats:"162–189",dimensions:"39.5 m length · 35.8 m span",first:"1997",operators:"Ryanair, United Airlines, Alaska Airlines" },
    { type:"B38M",model:"737 MAX 8",manufacturer:"Boeing",engines:"2 × CFM LEAP-1B",power:"~28,000 lbf thrust each",range:"6,570 km",cruise:"Mach 0.79",mtow:"82,190 kg",empty:"45,070 kg",seats:"162–178",dimensions:"39.52 m length · 35.92 m span",first:"2016",operators:"Ryanair, Southwest, American Airlines" },
    { type:"B738",model:"737-800",manufacturer:"Boeing",engines:"2 × CFM56-7B",power:"24,200–27,300 lbf thrust each",range:"5,765 km",cruise:"Mach 0.785",mtow:"79,000 kg",empty:"41,145 kg",seats:"162–189",dimensions:"39.5 m length · 35.8 m span",first:"1997",operators:"Ryanair, United Airlines, Alaska Airlines" },
    { type:"B739",model:"737-900ER",manufacturer:"Boeing",engines:"2 × CFM56-7B",power:"26,300–27,300 lbf thrust each",range:"5,900 km",cruise:"Mach 0.79",mtow:"85,130 kg",empty:"44,700 kg",seats:"180–220",dimensions:"42.1 m length · 35.8 m span",first:"2006",operators:"United Airlines, Alaska Airlines, KLM" },
    { type:"B752",model:"757-200",manufacturer:"Boeing",engines:"2 × Rolls-Royce RB211 / PW2000",power:"37,000–43,500 lbf thrust each",range:"7,250 km",cruise:"Mach 0.80",mtow:"115,680 kg",empty:"57,840 kg",seats:"200–239",dimensions:"47.32 m length · 38.05 m span",first:"1982",operators:"Delta Air Lines, United Airlines, Icelandair" },
    { type:"B763",model:"767-300ER",manufacturer:"Boeing",engines:"2 × GE CF6 / PW4000 / RB211",power:"~60,000 lbf thrust each",range:"11,070 km",cruise:"Mach 0.80",mtow:"186,880 kg",empty:"90,010 kg",seats:"218–269",dimensions:"54.94 m length · 47.57 m span",first:"1986",operators:"Delta Air Lines, United Airlines, UPS" },
    { type:"B772",model:"777-200ER",manufacturer:"Boeing",engines:"2 × GE90 / PW4000 / Trent 800",power:"~84,000–93,700 lbf thrust each",range:"13,080 km",cruise:"Mach 0.84",mtow:"297,550 kg",empty:"138,100 kg",seats:"313–396",dimensions:"63.73 m length · 60.93 m span",first:"1995",operators:"United Airlines, British Airways, Emirates" },
    { type:"B77W",model:"777-300ER",manufacturer:"Boeing",engines:"2 × GE90-115B",power:"115,300 lbf thrust each",range:"13,650 km",cruise:"Mach 0.84",mtow:"351,530 kg",empty:"167,800 kg",seats:"365–550",dimensions:"73.9 m length · 64.8 m span",first:"2003",operators:"Emirates, Qatar Airways, Cathay Pacific" },
    { type:"B788",model:"787-8 Dreamliner",manufacturer:"Boeing",engines:"2 × GEnx-1B / Trent 1000",power:"~64,000–76,000 lbf thrust each",range:"13,620 km",cruise:"Mach 0.85",mtow:"227,930 kg",empty:"119,950 kg",seats:"242–296",dimensions:"56.72 m length · 60.12 m span",first:"2009",operators:"American Airlines, ANA, Qatar Airways" },
    { type:"B789",model:"787-9 Dreamliner",manufacturer:"Boeing",engines:"2 × GEnx-1B / Trent 1000",power:"~64,000–76,000 lbf thrust each",range:"14,010 km",cruise:"Mach 0.85",mtow:"254,000 kg",empty:"128,850 kg",seats:"290–330",dimensions:"62.81 m length · 60.12 m span",first:"2013",operators:"United Airlines, Air New Zealand, Etihad" },
    { type:"B744",model:"747-400",manufacturer:"Boeing",engines:"4 × GE CF6 / PW4000 / RB211",power:"~56,000–63,000 lbf thrust each",range:"13,450 km",cruise:"Mach 0.85",mtow:"396,890 kg",empty:"178,800 kg",seats:"416–524",dimensions:"70.66 m length · 64.44 m span",first:"1988",operators:"Lufthansa, Atlas Air, Cargolux" },
    { type:"B748",model:"747-8",manufacturer:"Boeing",engines:"4 × GEnx-2B67",power:"66,500 lbf thrust each",range:"14,320 km",cruise:"Mach 0.86",mtow:"447,700 kg",empty:"220,128 kg",seats:"410–467",dimensions:"76.3 m length · 68.4 m span",first:"2010",operators:"Lufthansa, Korean Air, UPS" },
    { type:"E190",model:"E190",manufacturer:"Embraer",engines:"2 × GE CF34-10E",power:"18,500 lbf thrust each",range:"4,537 km",cruise:"Mach 0.82",mtow:"51,800 kg",empty:"27,800 kg",seats:"96–114",dimensions:"36.24 m length · 28.72 m span",first:"2004",operators:"KLM Cityhopper, Helvetic Airways" },
    { type:"E195",model:"E195-E2",manufacturer:"Embraer",engines:"2 × Pratt & Whitney PW1900G",power:"~23,000 lbf thrust each",range:"4,815 km",cruise:"Mach 0.82",mtow:"62,500 kg",empty:"35,000 kg",seats:"120–146",dimensions:"41.5 m length · 35.1 m span",first:"2017",operators:"Azul, Porter Airlines, KLM" },
    { type:"AT76",model:"ATR 72-600",manufacturer:"ATR",engines:"2 × Pratt & Whitney PW127M turboprop",power:"2,750 shp each",range:"1,528 km",cruise:"275 kt",mtow:"23,000 kg",empty:"13,600 kg",seats:"68–78",dimensions:"27.17 m length · 27.05 m span",first:"2007",operators:"Aer Lingus Regional, Loganair, Azul" },
    { type:"DH8D",model:"Dash 8 Q400",manufacturer:"De Havilland Canada",engines:"2 × Pratt & Whitney PW150A turboprop",power:"5,071 shp each",range:"2,040 km",cruise:"360 kt",mtow:"29,574 kg",empty:"17,185 kg",seats:"70–90",dimensions:"32.8 m length · 28.4 m span",first:"1998",operators:"Porter Airlines, QantasLink, Widerøe" },
    { type:"CRJ9",model:"CRJ900",manufacturer:"Bombardier",engines:"2 × GE CF34-8C5",power:"14,510 lbf thrust each",range:"2,876 km",cruise:"Mach 0.83",mtow:"38,330 kg",empty:"21,845 kg",seats:"76–90",dimensions:"36.2 m length · 24.9 m span",first:"2001",operators:"Lufthansa CityLine, Delta Connection" },
    { type:"C172",model:"172 Skyhawk",manufacturer:"Cessna",engines:"1 × Lycoming IO-360-L2A piston",power:"180 hp",range:"1,185 km",cruise:"122 kt",mtow:"1,111 kg",empty:"767 kg",seats:"4",dimensions:"8.28 m length · 11.0 m span",first:"1955",operators:"Flight schools, private owners" }
  ];
  const columnDefinitions = [
    { key: "callsign", label: "Callsign", sortable: true },
    { key: "icao", label: "ICAO24", sortable: true },
    { key: "registration", label: "Registration" },
    { key: "type", label: "Aircraft type" },
    { key: "model", label: "Aircraft model" },
    { key: "airlineLogo", label: "Airline logo" },
    { key: "airline", label: "Airline / operator" },
    { key: "originCountry", label: "Origin country" },
    { key: "origin", label: "Origin" },
    { key: "destination", label: "Destination" },
    { key: "altitude", label: "Altitude", sortable: true },
    { key: "geometricAltitude", label: "Geometric altitude", sortable: true },
    { key: "airspeed", label: "Airspeed", sortable: true },
    { key: "speed", label: "Ground speed", sortable: true },
    { key: "verticalSpeed", label: "Vertical speed", sortable: true },
    { key: "heading", label: "Heading", sortable: true },
    { key: "squawk", label: "Squawk", sortable: true },
    { key: "category", label: "Category" },
    { key: "categoryId", label: "ADS-B category ID" },
    { key: "status", label: "Flight status" },
    { key: "position", label: "Position" },
    { key: "positionUpdated", label: "Position updated" },
    { key: "lastContact", label: "Last contact" },
    { key: "sensors", label: "Sensors" },
    { key: "spi", label: "Special purpose" },
    { key: "positionSource", label: "Position source" },
    { key: "carbon", label: "CO₂ / hour" }
  ];
  const columnOrder = Array.isArray(settings.columnOrder)
    ? [...settings.columnOrder.filter((key) => columnDefinitions.some((column) => column.key === key)), ...columnDefinitions.map((column) => column.key).filter((key) => !settings.columnOrder.includes(key))]
    : columnDefinitions.map((column) => column.key);
  const visibleColumns = new Set(Array.isArray(settings.columns)
    ? settings.columns.filter((key) => columnDefinitions.some((column) => column.key === key))
    : columnDefinitions.filter((column) => column.key !== "airlineLogo").map((column) => column.key));
  let orderedVisibleColumns = columnOrder.filter((key) => visibleColumns.has(key));
  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const menuCloseTimers = new WeakMap();
  function setAnimatedMenu(menu, open) {
    clearTimeout(menuCloseTimers.get(menu));
    if (open) {
      menu.classList.remove("hidden");
      requestAnimationFrame(() => {
        if (!menu.classList.contains("hidden")) menu.classList.add("menu-open");
      });
    } else {
      menu.classList.remove("menu-open");
      menuCloseTimers.set(menu, setTimeout(() => {
        if (!menu.classList.contains("menu-open")) menu.classList.add("hidden");
      }, 200));
    }
  }
  function loadTrackHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(historyKey) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch (error) {
      console.error("Could not read local aircraft track history.", error);
      return {};
    }
  }
  function saveTrackHistory() {
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    for (const [icao, points] of Object.entries(aircraftTrail)) {
      aircraftTrail[icao] = points.filter((point) => point.time >= cutoff).slice(-120);
      if (!aircraftTrail[icao].length) delete aircraftTrail[icao];
    }
    const newestTracks = Object.entries(aircraftTrail).sort((a, b) => b[1].at(-1).time - a[1].at(-1).time).slice(0, 80);
    const retained = new Set(newestTracks.map(([icao]) => icao));
    for (const icao of Object.keys(aircraftTrail)) if (!retained.has(icao)) delete aircraftTrail[icao];
    try {
      localStorage.setItem(historyKey, JSON.stringify(aircraftTrail));
      scheduleAccountSync();
    } catch (error) {
      console.error("Could not save local aircraft track history.", error);
    }
  }
  function rememberAircraftPositions() {
    const now = Date.now();
    for (const flight of aircraft) {
      const points = aircraftTrail[flight.icao] || (aircraftTrail[flight.icao] = []);
      const last = points[points.length - 1];
      if (!last || now - last.time > 20_000 || distanceBetween(last, flight) > 0.08) {
        points.push({ lat: flight.lat, lon: flight.lon, time: now, heading: flight.heading, altitude: flight.baroAltitude });
      }
    }
    if (now - lastTrailSave > 10_000) {
      lastTrailSave = now;
      saveTrackHistory();
      updateReplayChoices();
      if (settings.routeTrail) updateAircraftTrail();
    }
  }
  function distanceBetween(a, b) {
    const radians = (value) => value * Math.PI / 180;
    const dLat = radians(b.lat - a.lat), dLon = radians(b.lon - a.lon);
    const arc = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
  }
  function readLocalList(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (error) {
      console.error(`Could not read ${key} from local storage.`, error);
      return [];
    }
  }
  function writeLocalList(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      scheduleAccountSync();
    } catch (error) {
      console.error(`Could not save ${key} to local storage.`, error);
      showMessage("The browser could not save this item. Check available storage.");
    }
  }
  const flightLogs = readLocalList("aeroam-flight-log-v1");
  const recentlyTracked = readLocalList("aeroam-recent-aircraft-v1");
  const savedLocations = readLocalList("aeroam-saved-locations-v1");
  const coordinates = (lat, lon) => `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? "E" : "W"}`;
  const formatClock = (date = new Date(), format = settings.clockFormat) => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...(format === "24" ? { hourCycle: "h23" } : { hour12: true }) });
  const saveSettings = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(settings));
      if (appReady) localStorage.setItem("aeroam-settings-updated-v1", String(Date.now()));
      scheduleAccountSync();
    } catch (error) {
      console.error("Could not save AeroAM settings.", error);
      showMessage("Settings could not be saved in this browser.");
    }
  };
  const showMessage = (message) => {
    const node = $("map-message");
    node.textContent = message;
    node.classList.remove("hidden");
    clearTimeout(showMessage.timer);
    showMessage.timer = setTimeout(() => node.classList.add("hidden"), 7000);
  };
  let aircraftMessage = "";
  const showAircraftMessage = (message) => {
    aircraftMessage = message;
    showMessage(message);
  };
  const clearAircraftMessage = () => {
    const node = $("map-message");
    if (aircraftMessage && node.textContent === aircraftMessage) {
      node.classList.add("hidden");
      clearTimeout(showMessage.timer);
    }
    aircraftMessage = "";
  };
  const setLocationLabel = () => {
    const { name, lat, lon } = settings.location;
    $("map-location-label").textContent = name;
    $("map-coordinates").textContent = coordinates(lat, lon);
    $("board-location").textContent = name;
    $("board-location-short").textContent = name.split(",")[0];
    $("setting-location").value = name;
  };
  function accountPayload() {
    return {
      settings,
      settingsUpdatedAt: Number(localStorage.getItem("aeroam-settings-updated-v1")) || Date.now(),
      flightLogs,
      recentlyTracked,
      savedLocations
    };
  }
  function scheduleAccountSync() {
    if (!accountUser || !accountAvailable || accountHydrating) return;
    clearTimeout(accountSyncTimer);
    accountSyncTimer = setTimeout(async () => {
      const version = ++accountDataVersion;
      try {
        const response = await fetch("/api/account/data", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ payload: accountPayload() })
        });
        const result = await response.json();
        if (version !== accountDataVersion) return;
        if (!response.ok) throw new Error(result.error?.message || `Account data sync returned HTTP ${response.status}`);
        $("account-status").textContent = `Signed in as ${accountUser.email} · Synced`;
      } catch (error) {
        if (version !== accountDataVersion) return;
        console.error("Could not sync AeroAM account data.", error);
        $("account-status").textContent = "Signed in, but data sync is temporarily unavailable.";
      }
    }, 1400);
  }
  function mergeAccountList(localItems, remoteItems, key) {
    const merged = new Map();
    for (const item of [...(remoteItems || []), ...(localItems || [])]) {
      const value = item && item[key];
      if (value) merged.set(value, item);
    }
    return [...merged.values()];
  }
  async function loadAccountData() {
    if (!accountUser || !accountAvailable) return;
    const user = accountUser;
    try {
      const response = await fetch("/api/account/data", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Account data returned HTTP ${response.status}`);
      const remote = data.payload;
      if (remote && typeof remote === "object") {
        accountHydrating = true;
        const localUpdatedAt = Number(localStorage.getItem("aeroam-settings-updated-v1")) || 0;
        const remoteUpdatedAt = Number(remote.settingsUpdatedAt) || 0;
        const location = Number(remote.settings?.location?.updatedAt || 0) > Number(settings.location?.updatedAt || 0)
          ? remote.settings.location
          : settings.location;
        if (remoteUpdatedAt > localUpdatedAt && remote.settings && typeof remote.settings === "object") {
          settings = { ...defaults, ...remote.settings, standby: true, location };
          localStorage.setItem(storageKey, JSON.stringify(settings));
          localStorage.setItem("aeroam-settings-updated-v1", String(remoteUpdatedAt));
        } else if (location !== settings.location) {
          settings.location = location;
          localStorage.setItem(storageKey, JSON.stringify(settings));
        }
        flightLogs.splice(0, flightLogs.length, ...mergeAccountList(flightLogs, remote.flightLogs, "id"));
        recentlyTracked.splice(0, recentlyTracked.length, ...mergeAccountList(recentlyTracked, remote.recentlyTracked, "icao").slice(0, 100));
        savedLocations.splice(0, savedLocations.length, ...mergeAccountList(savedLocations, remote.savedLocations, "key").slice(0, 100));
        localStorage.setItem("aeroam-flight-log-v1", JSON.stringify(flightLogs));
        localStorage.setItem("aeroam-recent-aircraft-v1", JSON.stringify(recentlyTracked));
        localStorage.setItem("aeroam-saved-locations-v1", JSON.stringify(savedLocations));
        accountHydrating = false;
        syncSettingsControls();
        renderFlightLog();
        renderRecentlyTracked();
        renderAccountLocations();
        scheduleAccountSync();
      } else {
        scheduleAccountSync();
      }
      if (user.id === accountUser?.id) updateAccountStatus();
    } catch (error) {
      accountHydrating = false;
      console.error("Could not load AeroAM account data.", error);
      $("account-status").textContent = "Signed in, but saved account data could not be loaded.";
    }
  }
  function updateAccountStatus() {
    const status = $("account-status");
    const signOut = $("account-sign-out");
    const authForm = document.querySelector(".account-email-auth");
    if (!accountAvailable) {
      status.textContent = "Persistent accounts are unavailable until DATABASE_URL is configured for this deployment.";
      signOut.classList.add("hidden");
      authForm.classList.remove("hidden");
      $("account-email-sign-in").disabled = true;
      $("account-email-sign-up").disabled = true;
      return;
    }
    if (accountUser) {
      status.textContent = `Signed in as ${accountUser.email}`;
      signOut.classList.remove("hidden");
      authForm.classList.add("hidden");
    } else {
      status.textContent = "Create an account or sign in with email to sync your flight log, saved locations and settings.";
      signOut.classList.add("hidden");
      $("account-email-sign-in").disabled = false;
      $("account-email-sign-up").disabled = false;
      authForm.classList.remove("hidden");
    }
  }
  async function syncAdminAccess() {
    const adminButton = $("menu-admin");
    if (!accountAvailable || !accountUser) {
      adminPassword = "";
      adminButton.classList.add("hidden");
      if ($("admin-page").classList.contains("active")) setPage("map-page");
      return;
    }
    try {
      const response = await fetch("/api/admin/access", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Admin access returned HTTP ${response.status}`);
      adminButton.classList.toggle("hidden", result.allowed !== true);
      if (result.allowed !== true && $("admin-page").classList.contains("active")) setPage("map-page");
    } catch (error) {
      adminButton.classList.add("hidden");
      console.error("Could not verify owner admin access.", error);
    }
  }
  async function loadAdminAnalytics() {
    const status = $("admin-analytics-status");
    const authForm = $("owner-admin-auth");
    const content = $("admin-analytics-content");
    if (!adminPassword) {
      authForm.classList.remove("hidden");
      content.classList.add("hidden");
      status.textContent = "Sign in with the owner account and enter the admin password to view analytics.";
      return;
    }
    status.textContent = "Loading analytics…";
    try {
      const response = await fetch("/api/admin/analytics", {
        cache: "no-store",
        headers: { "X-Admin-Password": adminPassword }
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 403 || response.status === 429) {
          adminPassword = "";
          $("owner-admin-password").value = "";
          authForm.classList.remove("hidden");
          content.classList.add("hidden");
        }
        throw new Error(response.status === 429
          ? "Too many failed attempts. Wait before trying the admin password again."
          : data.error?.message || `Analytics returned HTTP ${response.status}`);
      }
      authForm.classList.add("hidden");
      content.classList.remove("hidden");
      $("admin-total-visits").textContent = Number(data.totals.total_visits).toLocaleString();
      $("admin-unique-visitors").textContent = Number(data.totals.unique_visitors).toLocaleString();
      $("admin-page-views").textContent = Number(data.totals.page_views).toLocaleString();
      const periodLabels = { today: "Today", week: "Last 7 days", month: "Last 30 days" };
      $("admin-periods").replaceChildren(...data.periods.map((period) => {
        const card = el("article", "admin-period-card");
        card.append(el("span", "", periodLabels[period.period] || period.period));
        card.append(el("strong", "", `${Number(period.visits).toLocaleString()} visits`));
        card.append(el("small", "", `${Number(period.unique_visitors).toLocaleString()} unique · ${Number(period.page_views).toLocaleString()} views`));
        return card;
      }));
      const peak = Math.max(1, ...data.trend.map((day) => Number(day.page_views)));
      const chart = $("admin-traffic-chart");
      chart.replaceChildren(...data.trend.map((day, index) => {
        const bar = el("div", "admin-traffic-column");
        bar.title = `${day.day}: ${Number(day.page_views).toLocaleString()} views`;
        const fill = el("span", "admin-traffic-bar");
        fill.style.height = `${Math.max(2, Number(day.page_views) / peak * 100)}%`;
        bar.append(fill);
        if (index % 5 === 0 || index === data.trend.length - 1) {
          bar.append(el("small", "", new Date(`${day.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })));
        }
        return bar;
      }));
      $("admin-popular-pages").replaceChildren(...data.pages.map((page, index) => {
        const row = el("div", "admin-page-row");
        row.append(el("span", "admin-page-rank", String(index + 1).padStart(2, "0")));
        row.append(el("code", "", page.path));
        row.append(el("strong", "", Number(page.page_views).toLocaleString()));
        return row;
      }));
      $("admin-recent-visitors").replaceChildren(...data.recent.map((visitor) => {
        const row = el("div", "admin-visitor-row");
        row.append(el("code", "", `Visitor ${visitor.visitor_id}`));
        row.append(el("span", "", `${Number(visitor.total_visits).toLocaleString()} visits · ${Number(visitor.page_views).toLocaleString()} views`));
        row.append(el("span", "admin-visitor-last", `${visitor.last_path} · ${new Date(visitor.last_seen).toLocaleString()}`));
        return row;
      }));
      status.textContent = "Visitor IDs are anonymous and derived from a first-party browser cookie; IP addresses are not stored.";
    } catch (error) {
      console.error("Could not load owner analytics.", error);
      status.textContent = error.message || "Analytics could not be loaded.";
    }
  }
  async function initializeAccount() {
    try {
      const configResponse = await fetch("/api/account/config", { cache: "no-store" });
      if (!configResponse.ok) throw new Error(`Account configuration returned HTTP ${configResponse.status}`);
      const config = await configResponse.json();
      accountAvailable = config.configured === true;
      if (!accountAvailable) {
        updateAccountStatus();
        return;
      }
      const response = await fetch("/api/account/session", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Account session returned HTTP ${response.status}`);
      accountUser = data.user;
      updateAccountStatus();
      await syncAdminAccess();
      if (accountUser) await loadAccountData();
    } catch (error) {
      console.error("Could not initialize AeroAM account sign-in.", error);
      $("account-status").textContent = "Account sign-in is temporarily unavailable. Please try again later.";
    }
  }
  async function signInWithEmail(createAccount = false) {
    const email = $("account-email").value.trim();
    const password = $("account-password").value;
    if (!$("account-email").reportValidity() || !$("account-password").reportValidity()) return;
    try {
      const response = await fetch(createAccount ? "/api/account/register" : "/api/account/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const result = await response.json();
      if (!response.ok) {
        $("account-status").textContent = result.error?.message || "Email sign-in failed.";
        return;
      }
      accountUser = result.user;
      updateAccountStatus();
      await syncAdminAccess();
      await loadAccountData();
    } catch (error) {
      console.error(createAccount ? "Email account creation failed." : "Email sign-in failed.", error);
      $("account-status").textContent = "Email authentication is temporarily unavailable. Please try again.";
    }
  }
  async function signOutAccount() {
    clearTimeout(accountSyncTimer);
    accountDataVersion += 1;
    try {
      const response = await fetch("/api/account/logout", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Sign-out returned HTTP ${response.status}`);
      accountUser = null;
      $("account-password").value = "";
      updateAccountStatus();
      await syncAdminAccess();
    } catch (error) {
      console.error("AeroAM sign-out failed.", error);
      showMessage("Could not sign out. Please try again.");
    }
  }
  function saveCurrentLocationToAccount() {
    if (!accountUser) {
      showMessage("Sign in to save locations to your account.");
      return;
    }
    const location = { ...settings.location, key: `${settings.location.lat.toFixed(4)},${settings.location.lon.toFixed(4)}`, savedAt: Date.now() };
    const existingIndex = savedLocations.findIndex((entry) => entry.key === location.key);
    if (existingIndex >= 0) savedLocations.splice(existingIndex, 1);
    savedLocations.unshift(location);
    savedLocations.splice(100);
    writeLocalList("aeroam-saved-locations-v1", savedLocations);
    renderAccountLocations();
    showMessage(`${location.name} saved to your account.`);
  }
  function renderAccountLocations() {
    const target = $("account-saved-locations");
    target.replaceChildren();
    if (!savedLocations.length) {
      target.append(el("div", "empty-row", "No saved locations yet."));
      return;
    }
    for (const saved of savedLocations) {
      const button = el("button", "account-location", `${saved.name} · ${coordinates(saved.lat, saved.lon)}`);
      button.type = "button";
      button.addEventListener("click", () => selectLocation(saved));
      target.append(button);
    }
  }

  function initializeMap() {
    if (!window.maplibregl) {
      showMessage("The map library did not load. Check your connection and reload AeroAM.");
      return;
    }
    currentMapTheme = settings.theme;
    map = new maplibregl.Map({
      container: "map",
      style: settings.theme === "light" ? "https://tiles.openfreemap.org/styles/bright" : "https://tiles.openfreemap.org/styles/dark",
      center: sharedFlightCenter || [settings.location.lon, settings.location.lat], zoom: sharedFlightCenter ? 8 : 7, pitch: 0,
      attributionControl: true, canvasContextAttributes: { antialias: true }
    });
    setStandby(settings.standby);
    map.on("styleimagemissing", (event) => {
      if (!/^circle-\d+$/.test(event.id) || map.hasImage(event.id)) return;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 24;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.beginPath();
      context.arc(12, 12, 8, 0, Math.PI * 2);
      context.fillStyle = "#ffffff";
      context.fill();
      map.addImage(event.id, context.getImageData(0, 0, 24, 24), { pixelRatio: 2 });
    });
    map.on("moveend", scheduleAircraftRefresh);
    map.on("moveend", updateAirports);
    map.on("zoomend", () => { renderAirportMarkers(); renderAircraft(); });
    map.getCanvasContainer().addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const now = Date.now();
      if (now - replayContextClickAt <= 550) hideReplayOverlay();
      replayContextClickAt = now;
    });
    map.on("load", () => { refreshAircraft(); updateAirports(); installAircraftTrailLayer(); });
    map.on("style.load", () => { installAircraftTrailLayer(); });
    refreshTimer = setInterval(refreshAircraft, 20000);
    if (!sharedFlightIcao) geolocate(true);
  }

  function scheduleAircraftRefresh() {
    if (collisionSession || atcSession) return;
    clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = setTimeout(refreshAircraft, 400);
  }

  async function refreshAircraft() {
    if (!map || collisionSession || atcSession) return;
    if (Date.now() < nextAircraftRefreshAt) return;
    const minimumInterval = 3_000 - (Date.now() - lastAircraftRefreshAt);
    if (minimumInterval > 0) {
      clearTimeout(refreshDebounceTimer);
      refreshDebounceTimer = setTimeout(() => {
        refreshDebounceTimer = undefined;
        refreshAircraft();
      }, minimumInterval);
      return;
    }
    lastAircraftRefreshAt = Date.now();
    if (requestController) requestController.abort();
    requestController = new AbortController();
    const bounds = map.getBounds();
    const south = Math.max(-90, bounds.getSouth());
    const north = Math.min(90, bounds.getNorth());
    const west = bounds.getWest();
    const east = bounds.getEast();
    const longitudeSpan = east - west;
    const normalizedWest = ((west + 180) % 360 + 360) % 360 - 180;
    const normalizedEast = normalizedWest + longitudeSpan;
    const boxes = longitudeSpan >= 360 ? [[-180, 180]] :
      normalizedEast > 180 ? [[normalizedWest, 180], [-180, normalizedEast - 360]] :
      [[normalizedWest, normalizedEast]];
    try {
      const responses = await Promise.all(boxes.map(async ([minLon, maxLon]) => {
        const params = new URLSearchParams({
          lamin: south.toFixed(4), lomin: minLon.toFixed(4),
          lamax: north.toFixed(4), lomax: maxLon.toFixed(4)
        });
        const response = await fetch(`/api/aircraft?${params}`, { signal: requestController.signal });
        const data = await response.json();
        if (!response.ok) {
          const error = new Error(data.error?.message || `Aircraft service returned HTTP ${response.status}`);
          error.status = response.status;
          error.code = data.error?.code;
          error.retryAfterSeconds = data.error?.retryAfterSeconds || Number(response.headers.get("Retry-After"));
          throw error;
        }
        if (!Array.isArray(data.states)) throw new Error("Aircraft service returned an invalid state vector payload.");
        return data;
      }));
      clearAircraftMessage();
      const states = responses.flatMap((data) => data.states);
      aircraft = [...new Map(states.filter((row) => row[0] && Number.isFinite(row[5]) && Number.isFinite(row[6])).map((row) => [row[0], row])).values()].map((row) => ({
        icao: String(row[0]).trim().toUpperCase(), callsign: String(row[1] || "").trim(),
        country: row[2] || "", timePosition: row[3], lastContact: row[4],
        lon: row[5], lat: row[6], baroAltitude: row[7], onGround: Boolean(row[8]),
        velocity: row[9], heading: row[10], verticalRate: row[11], sensors: row[12], geoAltitude: row[13], squawk: row[14],
        airlineCode: String(row[1] || "").trim().slice(0, 3).toUpperCase(),
        aircraftType: aircraftDetailsCache.get(String(row[0]).trim().toUpperCase())?.t || "",
        categoryLabel: aircraftCategories[row[17]] || "",
        spi: Boolean(row[15]), positionSource: row[16], category: row[17]
      }));
      updateFlightFilters();
      rememberAircraftPositions();
      renderAircraft();
      if ($("traffic-page").classList.contains("active")) enrichTrafficAircraft();
      const showingCached = responses.some((data) => data.stale);
      const backupSources = [...new Set(responses.map((data) => data.source).filter((source) => source && source !== "opensky"))];
      const sourceLabel = backupSources.length
        ? ` · ${backupSources.map((source) => source === "adsb.lol" ? "ADS-B.lol" : source === "adsb.fi" ? "ADS-B.fi" : source).join(" / ")} backup`
        : "";
      $("aircraft-count").textContent = `${aircraft.length.toLocaleString()} aircraft in view${sourceLabel}${showingCached ? " · cached" : ""}`;
      $("board-count").textContent = aircraft.length.toLocaleString();
      renderStatistics();
      if (showingCached) {
        const delay = Math.max(...responses.map((data) => data.retryAfterSeconds || 0));
        if (delay > 0) deferAircraftRefresh(delay);
      }
      if (!sharedFlightHandled && sharedFlightIcao) {
        const sharedFlight = aircraft.find((flight) => flight.icao === sharedFlightIcao);
        if (sharedFlight) {
          sharedFlightHandled = true;
          setStandby(false);
          openAircraft(sharedFlight.icao);
        }
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Unable to refresh aircraft from OpenSky.", error);
      if (error.code === "rate_limited") {
        const delay = Math.min(60, Math.max(30, Number(error.retryAfterSeconds) || 60));
        deferAircraftRefresh(delay);
        $("aircraft-count").textContent = aircraft.length
          ? `${aircraft.length.toLocaleString()} aircraft · rate limited`
          : "Aircraft feed rate limited";
        if (!aircraft.length) showAircraftMessage(`Live traffic is temporarily paused by the provider. Retrying in about ${Math.ceil(delay / 60)} minute(s).`);
        return;
      }
      if (error.code === "authentication_failed") {
        $("aircraft-count").textContent = "Aircraft authentication failed";
        showAircraftMessage("OpenSky authentication failed. Check OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET in Render.");
        return;
      }
      deferAircraftRefresh(error.retryAfterSeconds || 15);
      $("aircraft-count").textContent = aircraft.length
        ? `${aircraft.length.toLocaleString()} aircraft · update unavailable`
        : "Live feed unavailable";
      if (!aircraft.length) {
        $("nearby-list").replaceChildren(el("div", "empty-row", "Live aircraft data is temporarily unavailable."));
        $("aircraft-table-body").replaceChildren(emptyTable("Live aircraft data is temporarily unavailable."));
        showAircraftMessage("OpenSky live traffic could not be reached. The map is still available; traffic will retry shortly.");
      }
    }
  }

  function deferAircraftRefresh(seconds) {
    const delay = Math.max(5, Math.min(Number(seconds) || 60, 86_400));
    nextAircraftRefreshAt = Date.now() + delay * 1000;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      nextAircraftRefreshAt = 0;
      refreshAircraft();
    }, delay * 1000);
  }

  function markerMarkup(flight, selected = false) {
    const nearUser = distanceKm(flight) <= 50;
    const marker = el("div", `plane-glyph${selected ? " selected" : ""}${nearUser ? " near-user" : ""}`);
    marker.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${aircraftIconPath}"/></svg>`;
    if (settings.labels && map?.getZoom() >= 7) marker.appendChild(el("span", "plane-label", flight.callsign || flight.icao));
    return marker;
  }

  function renderAircraft() {
    if (!map || collisionSession || atcSession) return;
    const visibleAircraft = getFilteredAircraft();
    const liveIcaos = new Set(visibleAircraft.map((flight) => flight.icao));
    for (const [icao, marker] of markers) {
      if (!liveIcaos.has(icao)) {
        const frame = markerAnimations.get(icao);
        if (frame) cancelAnimationFrame(frame);
        markerAnimations.delete(icao);
        marker.remove();
        markers.delete(icao);
      }
    }
    for (const flight of visibleAircraft) {
      let marker = markers.get(flight.icao);
      if (!marker) {
        const element = el("button", "plane-marker marker-entering");
        element.type = "button";
        element.setAttribute("aria-label", `Aircraft ${flight.callsign}`);
        element.title = flight.callsign;
        marker = new maplibregl.Marker({ element, anchor: "center", rotationAlignment: "map" })
          .setLngLat([flight.lon, flight.lat]).addTo(map);
        element.addEventListener("click", () => openAircraft(flight.icao));
        element.addEventListener("animationend", () => element.classList.remove("marker-entering"), { once: true });
        markers.set(flight.icao, marker);
      }
      animateMarker(marker, flight.lat, flight.lon, flight.icao);
      marker.getElement().innerHTML = markerMarkup(flight, flight.icao === selectedIcao).outerHTML;
      const glyph = marker.getElement().querySelector(".plane-glyph");
      if (glyph) glyph.style.transform = `rotate(${Number.isFinite(flight.heading) ? flight.heading : 0}deg)`;
      marker.getElement().title = flight.callsign;
      marker.getElement().setAttribute("aria-label", `Aircraft ${flight.callsign || flight.icao}`);
    }
    renderNearby(visibleAircraft);
    renderTable(visibleAircraft);
    if (settings.trackAircraft && settings.standby && selectedIcao) {
      const tracked = aircraft.find((flight) => flight.icao === selectedIcao);
      if (tracked && map.getZoom() < 7) map.setZoom(7);
      const center = map.getCenter();
      if (tracked && distanceBetween({ lat: center.lat, lon: center.lng }, tracked) > 0.15) map.easeTo({ center: [tracked.lon, tracked.lat], duration: 600, essential: false });
    }
  }

  function animateMarker(marker, targetLat, targetLon, icao) {
    const previousFrame = markerAnimations.get(icao);
    if (previousFrame) cancelAnimationFrame(previousFrame);
    const start = marker.getLngLat();
    const startedAt = performance.now();
    const duration = 1100;
    const animate = (now) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - (1 - progress) ** 3;
      marker.setLngLat([
        start.lng + (targetLon - start.lng) * eased,
        start.lat + (targetLat - start.lat) * eased
      ]);
      if (progress < 1) markerAnimations.set(icao, requestAnimationFrame(animate));
      else markerAnimations.delete(icao);
    };
    markerAnimations.set(icao, requestAnimationFrame(animate));
  }

  function distanceKm(flight) {
    return distanceBetween(settings.location, flight);
  }
  function installAircraftTrailLayer() {
    if (!map || !map.isStyleLoaded()) return;
    if (!map.getSource("aircraft-trail")) {
      map.addSource("aircraft-trail", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "aircraft-trail-line", type: "line", source: "aircraft-trail", paint: {
        "line-color": getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ffffff",
        "line-width": 2.5, "line-opacity": 0.78, "line-dasharray": [1.5, 1.5]
      } });
    }
    if (!map.getSource("replay-route")) {
      map.addSource("replay-route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "replay-route-line", type: "line", source: "replay-route", paint: {
        "line-color": getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ffffff",
        "line-width": 3, "line-opacity": 0.9
      } });
    }
    updateAircraftTrail();
    if (replayActiveIcao) setReplayRoute(aircraftTrail[replayActiveIcao] || []);
    if (collisionSession || atcSession) setCollisionMapLayers(true);
  }
  function setCollisionMapLayers(hidden) {
    if (!map) return;
    for (const layerId of ["aircraft-trail-line", "replay-route-line"]) {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", hidden ? "none" : "visible");
    }
  }
  function trailFeatures(points) {
    const segments = [];
    let segment = [];
    for (const point of points) {
      const previous = segment.at(-1);
      if (previous && (distanceBetween(previous, point) > 80 || point.time - previous.time > 20 * 60_000)) {
        if (segment.length > 1) segments.push(segment);
        segment = [];
      }
      segment.push(point);
    }
    if (segment.length > 1) segments.push(segment);
    return segments.map((entries) => ({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: entries.map((entry) => [entry.lon, entry.lat]) }
    }));
  }
  function updateAircraftTrail() {
    if (!map?.getSource("aircraft-trail")) return;
    const points = settings.routeTrail && selectedIcao ? aircraftTrail[selectedIcao] || [] : [];
    const source = map.getSource("aircraft-trail");
    source.setData({ type: "FeatureCollection", features: trailFeatures(points) });
    $("trail-button")?.setAttribute("aria-pressed", String(settings.routeTrail));
  }
  function setReplayRoute(points) {
    const source = map?.getSource("replay-route");
    if (!source) return;
    source.setData({ type: "FeatureCollection", features: replayOverlayHidden ? [] : trailFeatures(points) });
  }
  function hideReplayOverlay() {
    replayOverlayHidden = true;
    replayMarker?.getElement().classList.add("replay-overlay-hidden");
    const source = map?.getSource("replay-route");
    if (source) source.setData({ type: "FeatureCollection", features: [] });
  }
  function rememberTrackedFlight(flight) {
    const item = flightMetadata(flight);
    const record = {
      icao: flight.icao, callsign: flight.callsign || "", registration: item.r || "",
      type: item.t || flight.aircraftType || "", model: item.desc || "",
      airline: item.ownOp || airlineNames[flight.airlineCode] || "",
      country: flight.country || "", lastSeen: Date.now()
    };
    const next = [record, ...recentlyTracked.filter((entry) => entry.icao !== record.icao)].slice(0, 30);
    recentlyTracked.splice(0, recentlyTracked.length, ...next);
    writeLocalList("aeroam-recent-aircraft-v1", recentlyTracked);
    renderRecentlyTracked();
  }
  function renderRecentlyTracked() {
    const target = $("recent-aircraft-list");
    if (!target) return;
    if (!recentlyTracked.length) {
      target.replaceChildren(el("div", "empty-row", "Aircraft you select on the live map will appear here."));
      return;
    }
    target.replaceChildren(...recentlyTracked.slice(0, 12).map((item) => {
      const card = el("button", "recent-aircraft-item");
      card.type = "button";
      card.append(el("strong", "", item.callsign || item.icao), el("span", "", [item.registration, item.type, item.airline].filter(Boolean).join(" · ") || item.country));
      card.addEventListener("click", () => {
        const flight = aircraft.find((entry) => entry.icao === item.icao);
        if (flight) openAircraft(flight.icao);
        else showMessage(`${item.callsign || item.icao} is no longer in the current live map feed.`);
      });
      return card;
    }));
  }
  function altitude(flight) {
    if (flight.onGround) return "On ground";
    return Number.isFinite(flight.baroAltitude) ? `${Math.round(flight.baroAltitude * 3.28084).toLocaleString()} ft` : "—";
  }
  function speed(flight) {
    return Number.isFinite(flight.velocity) ? `${Math.round(flight.velocity * 1.94384)} kt` : "—";
  }
  function heading(flight) {
    return Number.isFinite(flight.heading) ? `${Math.round(flight.heading)}°` : "—";
  }
  function emptyTable(message) {
    const row = el("tr");
    const cell = el("td", "empty-row", message);
    cell.colSpan = Math.max(1, orderedVisibleColumns.length);
    row.appendChild(cell);
    return row;
  }
  function getFilteredAircraft() {
    const airline = $("airline-filter")?.value || "";
    const type = $("aircraft-type-filter")?.value || "";
    return aircraft.filter((flight) => (!airline || flight.airlineCode === airline) &&
      (!type || flight.aircraftType.toUpperCase() === type));
  }
  function updateFlightFilters() {
    const airlineSelect = $("airline-filter");
    const typeSelect = $("aircraft-type-filter");
    if (!airlineSelect || !typeSelect) return;
    const previousAirline = airlineSelect.value;
    const previousType = typeSelect.value;
    const airlines = [...new Set(aircraft.map((flight) => flight.airlineCode).filter((code) => airlineNames[code]))].sort();
    const types = [...new Set(aircraft.map((flight) => flight.aircraftType).filter(Boolean))].sort();
    airlineSelect.replaceChildren(new Option("All airlines", ""), ...airlines.map((code) => new Option(airlineNames[code], code)));
    typeSelect.replaceChildren(new Option("All types", ""), ...types.map((model) => new Option(model, model.toUpperCase())));
    if (airlines.includes(previousAirline)) airlineSelect.value = previousAirline;
    if (types.some((model) => model.toUpperCase() === previousType)) typeSelect.value = previousType;
  }
  function renderNearby(flights = getFilteredAircraft()) {
    const nearest = [...flights].sort((a, b) => distanceKm(a) - distanceKm(b)).slice(0, 3);
    if (!nearest.length) {
      $("nearby-list").replaceChildren(el("div", "empty-row", "No aircraft in the current map view."));
      return;
    }
    const list = $("nearby-list");
    list.replaceChildren(...nearest.map((flight) => {
      const row = el("div", "nearby-row");
      row.addEventListener("click", () => openAircraft(flight.icao));
      row.append(el("span", "mini-plane", "✈"));
      const meta = el("span", "nearby-meta");
      meta.append(el("span", "nearby-callsign", flight.callsign || flight.icao));
      meta.append(el("span", "nearby-route", [flight.country, `${Math.round(distanceKm(flight))} km away`].filter(Boolean).join(" · ")));
      row.append(meta);
      const value = el("span", "nearby-alt");
      if (flight.onGround) value.append(el("span", "", "On ground"));
      else if (Number.isFinite(flight.baroAltitude)) value.append(el("span", "", altitude(flight)));
      if (Number.isFinite(flight.velocity)) value.append(el("span", "", speed(flight)));
      if (value.childElementCount) row.append(value);
      return row;
    }));
  }
  function flightMetadata(flight) {
    return aircraftDetailsCache.get(flight.icao) || {};
  }
  function flightColumnValue(flight, key) {
    const data = flightMetadata(flight);
    const aircraftType = data.t || flight.aircraftType;
    const values = {
      callsign: flight.callsign,
      icao: flight.icao,
      registration: data.r,
      type: aircraftType,
      model: data.desc,
      airline: data.ownOp || airlineNames[flight.airlineCode],
      originCountry: flight.country,
      origin: data.from,
      destination: data.to,
      altitude: flight.onGround ? "On ground" : Number.isFinite(flight.baroAltitude) ? altitude(flight) : "",
      geometricAltitude: Number.isFinite(flight.geoAltitude) ? `${Math.round(flight.geoAltitude * 3.28084).toLocaleString()} ft` : Number.isFinite(data.alt_geom) ? `${Math.round(data.alt_geom)} ft` : "",
      airspeed: Number.isFinite(data.ias) ? `${Math.round(data.ias)} kt IAS` : Number.isFinite(data.tas) ? `${Math.round(data.tas)} kt TAS` : "",
      speed: Number.isFinite(flight.velocity) ? speed(flight) : "",
      verticalSpeed: Number.isFinite(flight.verticalRate) ? `${Math.round(flight.verticalRate * 196.85)} ft/min` : "",
      heading: Number.isFinite(flight.heading) ? heading(flight) : "",
      squawk: flight.squawk,
      category: data.category || flight.categoryLabel,
      categoryId: Number.isFinite(flight.category) ? String(flight.category) : "",
      status: data.emergency && data.emergency !== "none" ? `Emergency · ${data.emergency}` : flight.onGround ? "On ground" : "Airborne",
      position: `${flight.lat.toFixed(3)}, ${flight.lon.toFixed(3)}`,
      positionUpdated: Number.isFinite(flight.timePosition) ? new Date(flight.timePosition * 1000).toLocaleTimeString() : "",
      lastContact: Number.isFinite(flight.lastContact) ? new Date(flight.lastContact * 1000).toLocaleTimeString() : "",
      sensors: Array.isArray(flight.sensors) ? flight.sensors.join(", ") : "",
      spi: flight.spi ? "Yes" : "",
      positionSource: Number.isFinite(flight.positionSource) ? ["ADS-B", "ASTERIX", "MLAT", "FLARM"][flight.positionSource] || String(flight.positionSource) : "",
      carbon: carbonRate(aircraftType)
    };
    return values[key] || "";
  }
  function renderTable(flights = getFilteredAircraft()) {
    const header = $("aircraft-table-head");
    const headerRow = el("tr");
    for (const key of orderedVisibleColumns) {
      const definition = columnDefinitions.find((column) => column.key === key);
      const th = el("th");
      if (definition.sortable) {
        const button = el("button", "", `${definition.label.toUpperCase()} ↕`);
        button.dataset.sort = key;
        button.addEventListener("click", () => {
          sortAscending = sortKey === key ? !sortAscending : true;
          sortKey = key;
          renderTable();
        });
        th.append(button);
      } else {
        th.textContent = definition.label.toUpperCase();
      }
      headerRow.append(th);
    }
    header.replaceChildren(headerRow);
    const query = $("aircraft-search").value.trim().toLowerCase();
    const sorted = [...flights].filter((flight) => [
      flight.callsign, flight.icao, flight.country, flight.airlineCode, flight.aircraftType,
      ...["registration", "type", "model", "airline", "origin", "destination"].map((key) => flightColumnValue(flight, key))
    ].join(" ").toLowerCase().includes(query));
    sorted.sort((a, b) => {
      const values = [flightColumnValue(a, sortKey), flightColumnValue(b, sortKey)];
      const numericKeys = ["altitude", "geometricAltitude", "airspeed", "speed", "verticalSpeed", "heading", "squawk"];
      const numericValue = (flight, value) => keyToNumber(sortKey, flight, value);
      const left = numericKeys.includes(sortKey) ? numericValue(a, values[0]) : values[0];
      const right = numericKeys.includes(sortKey) ? numericValue(b, values[1]) : values[1];
      const comparison = typeof left === "number" && typeof right === "number"
        ? left - right : String(left).localeCompare(String(right));
      return comparison * (sortAscending ? 1 : -1);
    });
    if (!sorted.length) {
      $("aircraft-table-body").replaceChildren(emptyTable(query ? "No aircraft match your search." : "No aircraft in the current map view."));
      return;
    }
    $("aircraft-table-body").replaceChildren(...sorted.map((flight) => {
      const row = el("tr");
      row.addEventListener("click", () => openAircraft(flight.icao));
      row.append(...orderedVisibleColumns.map((key) => {
        const cell = el("td");
        if (key === "callsign") {
          cell.append(el("span", "table-callsign", flight.callsign), el("span", "table-sub", flight.icao));
        } else {
          cell.textContent = flightColumnValue(flight, key);
        }
        return cell;
      }));
      return row;
    }));
  }
  function keyToNumber(key, flight, value) {
    if (key === "altitude") return flight.baroAltitude ?? -1;
    if (key === "geometricAltitude") return flight.geoAltitude ?? -1;
    if (key === "speed") return flight.velocity ?? -1;
    if (key === "heading") return flight.heading ?? -1;
    if (key === "verticalSpeed") return flight.verticalRate ?? -1;
    if (key === "airspeed") return flightMetadata(flight).ias ?? flightMetadata(flight).tas ?? -1;
    return Number(value) || -1;
  }

  function renderStatistics() {
    const highlights = $("stats-highlights");
    if (!highlights) return;
    const airborne = aircraft.filter((flight) => !flight.onGround);
    const fastest = [...airborne].filter((flight) => Number.isFinite(flight.velocity)).sort((a, b) => b.velocity - a.velocity)[0];
    const highest = [...airborne].filter((flight) => Number.isFinite(flight.baroAltitude)).sort((a, b) => b.baroAltitude - a.baroAltitude)[0];
    const ground = aircraft.filter((flight) => flight.onGround);
    const altitudes = airborne.map((flight) => flight.baroAltitude).filter(Number.isFinite);
    const velocities = airborne.map((flight) => flight.velocity).filter(Number.isFinite);
    const countries = new Set(aircraft.map((flight) => flight.country).filter(Boolean));
    const mean = (values) => values.length ? values.reduce((total, value) => total + value, 0) / values.length : NaN;
    highlights.replaceChildren(
      statCard("Fastest live aircraft", fastest ? fastest.callsign : "—", fastest ? speed(fastest) : "No airborne data"),
      statCard("Highest altitude", highest ? highest.callsign : "—", highest ? altitude(highest) : "No airborne data"),
      statCard("Airborne now", airborne.length.toLocaleString(), `${aircraft.length.toLocaleString()} aircraft in map view`),
      statCard("On the ground", ground.length.toLocaleString(), "Live aircraft reporting ground status"),
      statCard("Average altitude", Number.isFinite(mean(altitudes)) ? `${Math.round(mean(altitudes) * 3.28084).toLocaleString()} ft` : "—", "Airborne aircraft with altitude data"),
      statCard("Average ground speed", Number.isFinite(mean(velocities)) ? `${Math.round(mean(velocities) * 1.94384)} kt` : "—", "Airborne aircraft with speed data"),
      statCard("Countries represented", countries.size.toLocaleString(), "Unique origin-country labels in this view")
    );

    const airlineCounts = new Map();
    const categoryCounts = new Map();
    for (const flight of airborne) {
      if (airlineNames[flight.airlineCode]) airlineCounts.set(airlineNames[flight.airlineCode], (airlineCounts.get(airlineNames[flight.airlineCode]) || 0) + 1);
      const category = flight.aircraftType || aircraftCategories[flight.category] || "Unclassified";
      categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
    }
    renderStatBars("stats-airlines", airlineCounts, "Airline prefix unavailable for some aircraft.");
    renderStatBars("stats-types", categoryCounts, "Aircraft category was not supplied.");
  }
  function statCard(label, value, detail) {
    const card = el("section", "info-card stat-card");
    card.append(el("span", "eyebrow", label.toUpperCase()), el("strong", "", value), el("small", "", detail));
    return card;
  }
  async function enrichTrafficAircraft() {
    if (trafficMetadataBusy) return;
    trafficMetadataBusy = true;
    try {
      const candidates = getFilteredAircraft().filter((flight) =>
        !aircraftDetailsAttempted.has(flight.icao) && !aircraftDetailsCache.has(flight.icao)
      ).slice(0, 8);
      for (const flight of candidates) {
        if (!document.querySelector("#traffic-page.active")) break;
        await enrichAircraftDetails(flight);
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    } finally {
      trafficMetadataBusy = false;
    }
  }
  function renderStatBars(id, counts, emptyMessage) {
    const container = $(id);
    if (!container) return;
    const items = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
    container.replaceChildren();
    if (!items.length) {
      container.append(el("div", "empty-row", emptyMessage));
      return;
    }
    const maximum = items[0][1];
    for (const [label, count] of items) {
      const row = el("div", "stats-bar-row");
      const caption = el("div", "stats-bar-caption");
      caption.append(el("span", "", label), el("strong", "", String(count)));
      const track = el("div", "stats-bar-track");
      const bar = el("span", "stats-bar-fill");
      bar.style.width = `${Math.max(4, count / maximum * 100)}%`;
      track.append(bar);
      row.append(caption, track);
      container.append(row);
    }
  }

  function openAircraft(icao, loadDetails = true) {
    const flight = aircraft.find((item) => item.icao === icao);
    if (!flight) return;
    selectedIcao = icao;
    rememberTrackedFlight(flight);
    renderAircraft();
    updateAircraftTrail();
    $("detail-kicker").textContent = settings.detailed ? "AIRCRAFT · DETAILED" : "AIRCRAFT · MINIMAL";
    $("detail-share").classList.remove("hidden");
    $("detail-title").textContent = flight.callsign || flight.icao;
    const content = $("detail-content");
    content.replaceChildren();
    const data = flightMetadata(flight);
    const summary = el("div", "detail-summary");
    summary.append(el("strong", "", flight.callsign || flight.icao));
    const summaryText = [flight.country, flight.onGround ? "On ground" : "Airborne"].filter(Boolean).join(" · ");
    if (summaryText) summary.append(el("p", "", summaryText));
    content.append(summary);
    const fields = [
      ["Callsign", flight.callsign], ["Registration", data.r], ["ICAO24", flight.icao],
      ["Aircraft type", data.t || flight.aircraftType], ["Aircraft model", data.desc],
      ["Airline", data.ownOp || airlineNames[flight.airlineCode]], ["Operator", data.ownOp],
      ["Origin", data.from], ["Destination", data.to],
      ["Altitude", flight.onGround ? "On ground" : Number.isFinite(flight.baroAltitude) ? altitude(flight) : ""],
      ["Airspeed", Number.isFinite(data.ias) ? `${Math.round(data.ias)} kt IAS` : Number.isFinite(data.tas) ? `${Math.round(data.tas)} kt TAS` : ""],
      ["Ground speed", Number.isFinite(flight.velocity) ? speed(flight) : ""],
      ["Vertical speed", Number.isFinite(flight.verticalRate) ? `${Math.round(flight.verticalRate * 196.85)} ft/min` : ""],
      ["Heading", Number.isFinite(flight.heading) ? heading(flight) : ""], ["Squawk", flight.squawk],
      ["Aircraft category", data.category || flight.categoryLabel],
      ["Flight status", data.emergency && data.emergency !== "none" ? `Emergency · ${data.emergency}` : flight.onGround ? "On ground" : "Airborne"], ["Origin country", flight.country],
      ["Distance from your location", `${distanceKm(flight).toFixed(1)} km`],
      ["Latitude", `${flight.lat.toFixed(5)}°`], ["Longitude", `${flight.lon.toFixed(5)}°`],
      ["Position updated", flight.timePosition ? new Date(flight.timePosition * 1000).toLocaleTimeString() : ""],
      ["Last contact", Number.isFinite(flight.lastContact) ? new Date(flight.lastContact * 1000).toLocaleTimeString() : ""],
      ["Geometric altitude", Number.isFinite(flight.geoAltitude) ? `${Math.round(flight.geoAltitude * 3.28084).toLocaleString()} ft` : Number.isFinite(data.alt_geom) ? `${Math.round(data.alt_geom)} ft` : ""],
      ["Position source", Number.isFinite(flight.positionSource) ? ["ADS-B", "ASTERIX", "MLAT", "FLARM"][flight.positionSource] || String(flight.positionSource) : ""],
      ["Sensors", Array.isArray(flight.sensors) ? flight.sensors.join(", ") : ""],
      ["Special purpose indicator", typeof flight.spi === "boolean" ? flight.spi ? "Yes" : "No" : ""],
      ["ADS-B category ID", Number.isFinite(flight.category) ? String(flight.category) : ""]
    ].filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "");
    const detailLabels = settings.detailed ? fields : fields.filter(([label]) => ["Callsign", "Aircraft type", "Altitude", "Ground speed"].includes(label));
    const section = el("div", "detail-section");
    section.append(el("h3", "", settings.detailed ? "FLIGHT INFORMATION" : "FLIGHT SNAPSHOT"));
    const grid = el("div", "detail-grid");
    for (const [label, value] of detailLabels) {
      const field = el("div", "detail-field");
      field.append(el("span", "", label), el("strong", "", String(value)));
      grid.append(field);
    }
    section.append(grid);
    content.append(section);
    appendCarbonEstimate(content, data.t || flight.aircraftType);
    if (settings.detailed) {
      const additional = Object.entries(data).filter(([key, value]) =>
        !["hex", "type", "flight", "r", "t", "desc", "ownOp", "alt_baro", "alt_geom", "ias", "tas", "gs", "baro_rate", "track", "squawk", "category", "emergency", "lat", "lon", "from", "to", "seen", "seen_pos", "messages", "mlat", "tisb", "nav_modes"].includes(key) &&
        (typeof value === "number" || typeof value === "boolean" || typeof value === "string") && String(value).trim()
      );
      if (additional.length) {
        const extraSection = el("div", "detail-section");
        extraSection.append(el("h3", "", "ADDITIONAL AIRCRAFT DATA"));
        const extraGrid = el("div", "detail-grid");
        for (const [key, value] of additional) {
          const field = el("div", "detail-field");
          field.append(el("span", "", key.replaceAll("_", " ")), el("strong", "", String(value)));
          extraGrid.append(field);
        }
        extraSection.append(extraGrid);
        content.append(extraSection);
      }
    }
    if (settings.detailed && loadDetails) enrichAircraftDetails(flight);
    $("detail-panel").classList.add("open");
    $("detail-panel").setAttribute("aria-hidden", "false");
    $("panel-scrim").classList.add("open");
  }
  async function shareSelectedAircraft() {
    if (!selectedIcao) return;
    const url = new URL(location.href);
    url.searchParams.set("flight", selectedIcao);
    const sharedFlight = aircraft.find((entry) => entry.icao === selectedIcao);
    if (sharedFlight) {
      url.searchParams.set("lat", sharedFlight.lat.toFixed(5));
      url.searchParams.set("lon", sharedFlight.lon.toFixed(5));
    }
    url.hash = "";
    const title = sharedFlight?.callsign || selectedIcao;
    try {
      if (navigator.share) await navigator.share({ title: `AeroAM flight ${title}`, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        showMessage("Live flight link copied.");
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error("Could not share aircraft link.", error);
        showMessage("This browser could not share the flight link.");
      }
    }
  }

  function carbonRate(aircraftType) {
    if (!aircraftType) return "";
    const type = String(aircraftType).toUpperCase();
    const hourlyKg = /^(B74|B77|B78|A33|A34|A35|A38|A30)/.test(type) ? 20_000
      : /^(ATR|AT[467]|DH8|DHC|E[12])/.test(type) ? 1_200 : 7_500;
    return `≈ ${(hourlyKg / 1000).toFixed(1)} t/h`;
  }
  function appendCarbonEstimate(content, aircraftType) {
    const rate = carbonRate(aircraftType);
    if (!rate) return;
    const intensity = Math.min(100, Number.parseFloat(rate.match(/[\d.]+/)?.[0] || "0") / 20 * 100);
    const section = el("div", "detail-section carbon-section");
    section.append(el("h3", "", "ESTIMATED CO₂ RATE"));
    const indicator = el("div", "carbon-indicator");
    indicator.style.setProperty("--carbon-progress", `${intensity}%`);
    indicator.append(el("strong", "", rate), el("span", "", "per airborne hour"));
    section.append(indicator, el("small", "carbon-note", "Indicative aircraft-type estimate, not a whole-flight total."));
    content.append(section);
  }
  async function enrichAircraftDetails(flight) {
    if (aircraftDetailsAttempted.has(flight.icao)) return;
    aircraftDetailsAttempted.add(flight.icao);
    try {
      let data = aircraftDetailsCache.get(flight.icao);
      if (!data) {
        const response = await fetch(`https://api.adsb.lol/v2/hex/${encodeURIComponent(flight.icao)}`);
        if (response.ok) {
          const result = await response.json();
          data = result.ac?.[0] || null;
        }
        if (!data) {
          const fallback = await fetch(`https://hexdb.io/api/v1/aircraft/${encodeURIComponent(flight.icao)}`);
          if (!fallback.ok) throw new Error(`Aircraft registry returned HTTP ${fallback.status}`);
          const registry = await fallback.json();
          data = {
            r: registry.Registration, t: registry.Type, desc: registry.Model,
            ownOp: registry.RegisteredOwners
          };
        }
      }
      data ||= {};
      aircraftDetailsCache.set(flight.icao, data);
      flight.aircraftType = data.t || flight.aircraftType;
      if (selectedIcao === flight.icao) rememberTrackedFlight(flight);
      updateFlightFilters();
      const photoUrl = [data.image, data.photo, data.photo_url].find((url) => typeof url === "string" && /^https:\/\/[^ ]+$/i.test(url));
      if (photoUrl && !document.querySelector(".aircraft-photo")) {
        const image = el("img", "aircraft-photo");
        image.src = photoUrl;
        image.alt = `Aircraft photo of ${flight.callsign}`;
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        image.addEventListener("error", () => image.remove(), { once: true });
        $("detail-content").prepend(image);
      }
      renderAircraft();
      if (selectedIcao === flight.icao) openAircraft(flight.icao, false);
    } catch (error) {
      console.error(`Aircraft metadata lookup failed for ${flight.icao}.`, error);
      aircraftDetailsCache.set(flight.icao, {});
      if (selectedIcao === flight.icao) openAircraft(flight.icao, false);
    }
  }

  function updateAirports() {
    clearTimeout(airportUpdateTimer);
    if (!map || !settings.airports) {
      airportsInView = [];
      airportMarkers.splice(0).forEach((marker) => marker.remove());
      return;
    }
    const delay = Math.max(0, 1100 - (Date.now() - lastAirportRequestAt));
    airportUpdateTimer = setTimeout(loadAirports, delay);
  }
  async function loadAirports() {
    if (!map || !settings.airports) return;
    const bounds = map.getBounds();
    const rawLongitudeSpan = bounds.getEast() - bounds.getWest();
    const longitudeSpan = rawLongitudeSpan >= 0 ? rawLongitudeSpan : rawLongitudeSpan + 360;
    if (bounds.getNorth() - bounds.getSouth() > 32 || longitudeSpan > 56) return;
    const normalizeLongitude = (longitude) => ((longitude + 180) % 360 + 360) % 360 - 180;
    const west = normalizeLongitude(bounds.getWest());
    const east = normalizeLongitude(bounds.getEast());
    const longitudeWidth = west <= east ? east - west : 360 - west + east;
    if (longitudeWidth > 56) return;
    try {
      if (airportRequestController) airportRequestController.abort();
      airportRequestController = new AbortController();
      lastAirportRequestAt = Date.now();
      const params = new URLSearchParams({
        west: west.toFixed(4), south: bounds.getSouth().toFixed(4),
        east: east.toFixed(4), north: bounds.getNorth().toFixed(4)
      });
      const response = await fetch(`/api/airports?${params}`, { signal: airportRequestController.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Airport data returned HTTP ${response.status}`);
      const places = result.airports || [];
      const seen = new Set();
      const visiblePlaces = places.filter((place) => {
        const inLongitudeRange = west <= east ? place.lon >= west && place.lon <= east : place.lon >= west || place.lon <= east;
        if (place.lat < bounds.getSouth() || place.lat > bounds.getNorth() || !inLongitudeRange) return false;
        const key = place.icao ? `icao:${place.icao}` : place.iata ? `iata:${place.iata}` : `${place.lat.toFixed(3)},${place.lon.toFixed(3)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      airportsInView = visiblePlaces;
      renderAirportMarkers();
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Unable to refresh airport labels from OpenStreetMap.", error);
    }
  }
  function renderAirportMarkers() {
    if (!map || !settings.airports) return;
    airportMarkers.splice(0).forEach((marker) => marker.remove());
    const groups = new Map();
    for (const place of airportsInView) {
      const point = map.project([place.lon, place.lat]);
      const key = `${Math.floor(point.x / 42)},${Math.floor(point.y / 42)}`;
      const group = groups.get(key) || { places: [] };
      group.places.push(place);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const longitude = group.places.reduce((sum, place) => sum + place.lon, 0) / group.places.length;
      const latitude = group.places.reduce((sum, place) => sum + place.lat, 0) / group.places.length;
      const element = el("button", group.places.length > 1 ? "airport-marker airport-cluster" : "airport-marker");
      element.type = "button";
      element.textContent = group.places.length > 1 ? String(group.places.length) : "";
      const name = group.places.length > 1 ? `${group.places.length} airports or aerodromes` : group.places[0].name || "Unnamed aerodrome";
      element.title = name;
      element.setAttribute("aria-label", name);
      if (group.places.length === 1) element.innerHTML = '<span class="airport-dot"></span>';
      const marker = new maplibregl.Marker({ element, anchor: "center" }).setLngLat([longitude, latitude]).addTo(map);
      airportMarkers.push(marker);
      element.addEventListener("click", () => {
        if (group.places.length === 1) openAirport(group.places[0], group.places[0].name || "Unnamed aerodrome");
        else openAirportCluster(group.places);
      });
    }
  }
  function openAirportCluster(places) {
    $("detail-share").classList.add("hidden");
    $("detail-kicker").textContent = "AIRPORTS & AERODROMES";
    $("detail-title").textContent = `${places.length} nearby`;
    const content = $("detail-content");
    content.replaceChildren();
    const list = el("div", "airport-cluster-list");
    for (const place of places) {
      const button = el("button", "airport-cluster-item");
      button.type = "button";
      button.append(el("strong", "", place.name || "Unnamed aerodrome"), el("span", "", [place.icao, place.iata, place.type].filter(Boolean).join(" · ")));
      button.addEventListener("click", () => openAirport(place, place.name || "Unnamed aerodrome"));
      list.append(button);
    }
    content.append(list);
    $("detail-panel").classList.add("open");
    $("detail-panel").setAttribute("aria-hidden", "false");
    $("panel-scrim").classList.add("open");
  }
  function openAirport(place, name) {
    $("detail-share").classList.add("hidden");
    const icao = place.icao || "";
    const iata = place.iata || "";
    const elevation = Number.isFinite(place.elevationFt) ? `${Math.round(place.elevationFt).toLocaleString()} ft` : "Not listed";
    $("detail-kicker").textContent = "AIRPORT INFORMATION";
    $("detail-title").textContent = name;
    const content = $("detail-content");
    content.replaceChildren();
    const section = el("div", "detail-section");
    section.append(el("h3", "", "AIRPORT DATA"));
    const grid = el("div", "detail-grid");
    const airportFields = [
      ["Airport", name], ["ICAO", icao || "Not listed"], ["IATA", iata || "Not listed"],
      ["Facility type", place.type || "Not listed"], ["Elevation", elevation],
      ["Local time", "Looking up…"],
      ["Location", [place.municipality, place.country].filter(Boolean).join(", ") || "Not listed"],
      ["Latitude", `${Number(place.lat).toFixed(5)}°`], ["Longitude", `${Number(place.lon).toFixed(5)}°`]
    ];
    for (const [label, value] of airportFields) {
      const field = el("div", "detail-field");
      field.append(el("span", "", label), el("strong", "", value));
      if (label === "ICAO" || label === "IATA" || label === "Elevation") field.dataset.airportField = label.toLowerCase();
      if (label === "Local time") field.dataset.airportField = "local-time";
      grid.append(field);
    }
    section.append(grid);
    content.append(section);
    loadAirportLocalTime(place, grid.querySelector('[data-airport-field="local-time"] strong'));
    const notice = el("div", "detail-section");
    notice.append(el("h3", "", "LATEST METAR"));
    notice.append(el("div", "airport-condition", "Looking up airport weather…"));
    content.append(notice);
    if (icao) loadAirportMetar(icao, notice.querySelector(".airport-condition"));
    else notice.querySelector(".airport-condition").textContent = "This airport record has no ICAO code for METAR lookup.";
    const traffic = el("div", "detail-section");
    traffic.append(el("h3", "", "AIRPORT TRAFFIC"));
    const nearby = aircraft.filter((flight) => distanceBetween(place, flight) <= 35);
    const grounded = nearby.filter((flight) => flight.onGround).length;
    const mostCommon = (values) => [...values.filter(Boolean).reduce((counts, value) => counts.set(value, (counts.get(value) || 0) + 1), new Map())]
      .sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    const dominantAirline = mostCommon(nearby.map((flight) => airlineNames[flight.airlineCode] || flightMetadata(flight).ownOp));
    const dominantType = mostCommon(nearby.map((flight) => flightMetadata(flight).t || flight.aircraftType));
    const airportTraffic = el("div", "airport-condition");
    airportTraffic.append(document.createTextNode(`Ground aircraft visible in the live feed: ${grounded}. Arrivals and departures are not supplied by this position source.`));
    if (dominantAirline) airportTraffic.append(el("p", "", `Most observed airline nearby: ${dominantAirline}`));
    if (dominantType) airportTraffic.append(el("p", "", `Most observed aircraft type nearby: ${dominantType}`));
    traffic.append(airportTraffic);
    content.append(traffic);
    const tags = place.tags || place.extratags || {};
    const frequencies = place.frequencies?.length
      ? place.frequencies.map((frequency) => [`${frequency.type} frequency`, `${frequency.description} · ${frequency.frequency}`])
      : Object.entries(tags).filter(([key, value]) => /freq/i.test(key) && String(value).trim());
    if (frequencies.length) {
      const frequencySection = el("div", "detail-section");
      frequencySection.append(el("h3", "", "AIRPORT FREQUENCIES"));
      const frequencyGrid = el("div", "detail-grid");
      for (const [key, value] of frequencies) {
        const label = key.replace(/^(communication:|aeroway:)/i, "").replace(/frequency|freq/gi, "").replace(/[:_]+/g, " ").trim() || "Radio";
        const field = el("div", "detail-field");
        field.append(el("span", "", label.replace(/\b\w/g, (letter) => letter.toUpperCase())), el("strong", "", String(value)));
        frequencyGrid.append(field);
      }
      frequencySection.append(frequencyGrid);
      content.append(frequencySection);
    }
    const runways = [
      ["Active runway", tags.active_runway || tags["runway:active"]],
      ["Arrival runway", tags.arrival_runway || tags["runway:arrival"]],
      ["Departure runway", tags.departure_runway || tags["runway:departure"]]
    ].filter(([, value]) => value);
    if (runways.length) {
      const runwaySection = el("div", "detail-section");
      runwaySection.append(el("h3", "", "ACTIVE RUNWAYS"));
      const runwayGrid = el("div", "detail-grid");
      for (const [label, value] of runways) {
        const field = el("div", "detail-field");
        field.append(el("span", "", label), el("strong", "", String(value)));
        runwayGrid.append(field);
      }
      runwaySection.append(runwayGrid);
      content.append(runwaySection);
    }
    const atc = el("div", "detail-section");
    atc.append(el("h3", "", "LIVE ATC"));
    atc.append(el("div", "airport-condition", icao ? "Open LiveATC in a new tab to check feed availability for this airport." : "A published ICAO code is required to search LiveATC."));
    if (icao) {
      const link = el("a", "external-feed-link", "Search LiveATC feeds ↗");
      link.href = `https://www.liveatc.net/search/?icao=${encodeURIComponent(icao)}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      atc.append(link);
    }
    content.append(atc);
    $("detail-panel").classList.add("open");
    $("detail-panel").setAttribute("aria-hidden", "false");
    $("panel-scrim").classList.add("open");
  }
  async function loadAirportLocalTime(place, target) {
    if (!target) return;
    try {
      const params = new URLSearchParams({ latitude: String(place.lat), longitude: String(place.lon), current: "temperature_2m", timezone: "auto" });
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (!response.ok) throw new Error(`Timezone lookup returned HTTP ${response.status}`);
      const result = await response.json();
      target.textContent = `${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: result.timezone })} · ${result.timezone}`;
    } catch (error) {
      console.error("Airport local-time lookup failed.", error);
      target.closest(".detail-field")?.remove();
    }
  }

  async function loadAirportMetar(icao, target) {
    try {
      const response = await fetch(`/api/metar?ids=${encodeURIComponent(icao)}`);
      if (!response.ok) throw new Error(`METAR service returned HTTP ${response.status}`);
      const [metar] = await response.json();
      if (!metar) {
        target.textContent = "No recent METAR was reported for this airport.";
        return;
      }
      const wind = metar.wspd == null ? "—" : `${metar.wdir === "VRB" ? "Variable" : `${metar.wdir}°`} at ${metar.wspd} kt${metar.wgst ? `, gusting ${metar.wgst} kt` : ""}`;
      target.replaceChildren();
      target.append(el("strong", "", metar.fltcat || "METAR"), el("br"), document.createTextNode(`${metar.rawOb || ""}\nWind ${wind} · Visibility ${metar.visib ?? "—"} · Temp ${metar.temp ?? "—"}°C · QNH ${metar.altim ?? "—"} hPa`));
    } catch (error) {
      console.error(`Unable to load METAR for ${icao}.`, error);
      target.textContent = "Current METAR is unavailable.";
    }
  }

  async function updateWeather() {
    const { lat, lon } = settings.location;
    try {
      const params = new URLSearchParams({ latitude: lat, longitude: lon, current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,visibility", daily: "sunrise,sunset", timezone: "auto", forecast_days: "1" });
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
      const data = await response.json();
      weatherData = data;
      const current = data.current;
      const description = weatherDescription(current.weather_code);
      $("weather-temp").textContent = `${Math.round(current.temperature_2m)}°`;
      $("weather-summary").textContent = description.label;
      $("weather-icon").textContent = description.icon;
      $("weather-wind").textContent = `${Math.round(current.wind_speed_10m)} km/h`;
      $("weather-visibility").textContent = Number.isFinite(current.visibility) ? `${(current.visibility / 1000).toFixed(1)} km` : "—";
      $("weather-feels").textContent = `${Math.round(current.apparent_temperature)}°`;
      $("sunrise").textContent = `Sunrise ${new Date(data.daily.sunrise[0]).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      $("sunset").textContent = `Sunset ${new Date(data.daily.sunset[0]).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      $("board-temperature").textContent = `${Math.round(current.temperature_2m)}°`;
      $("standby-weather-icon").textContent = description.icon;
      $("standby-weather-temp").textContent = `${Math.round(current.temperature_2m)}°`;
    } catch (error) {
      console.error("Unable to refresh local weather.", error);
      $("weather-summary").textContent = "Weather unavailable";
    }
  }
  function weatherDescription(code) {
    if (code === 0) return { label: "Clear sky", icon: "☼" };
    if ([1, 2].includes(code)) return { label: "Partly cloudy", icon: "◒" };
    if (code === 3) return { label: "Overcast", icon: "☁" };
    if ([45, 48].includes(code)) return { label: "Fog", icon: "≋" };
    if ([51, 53, 55, 56, 57].includes(code)) return { label: "Drizzle", icon: "☂" };
    if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { label: "Rain", icon: "☂" };
    if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: "Snow", icon: "❄" };
    if ([95, 96, 99].includes(code)) return { label: "Thunderstorm", icon: "ϟ" };
    return { label: "Conditions unavailable", icon: "☁" };
  }

  async function loadRadioStations() {
    const select = $("radio-station");
    try {
      const response = await fetch("/api/radio");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Radio directory returned HTTP ${response.status}`);
      radioStations = data.stations || [];
      if (data.warning) showMessage(data.warning);
      select.replaceChildren(new Option(radioStations.length ? "Choose an Irish station…" : "No secure streams available", ""));
      for (const [index, station] of radioStations.entries()) select.append(new Option(station.name, String(index)));
    } catch (error) {
      console.error("Unable to load radio stations.", error);
      select.replaceChildren(new Option("Radio directory unavailable", ""));
    }
  }
  async function loadAirportQuizPool() {
    try {
      const response = await fetch("/api/quiz-airports?difficulty=hard");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Airport quiz data returned HTTP ${response.status}`);
      if (!Array.isArray(result.airports) || result.airports.length < 20) throw new Error("Airport quiz dataset is too small.");
      airportQuestionPool = result.airports;
      if ($("games-page").classList.contains("active")) startQuizRound();
    } catch (error) {
      console.error("Could not load the extended airport quiz dataset.", error);
    }
  }
  async function loadAviationStockData() {
    if (aviationStockController) aviationStockController.abort();
    const requestId = ++aviationStockGame.requestId;
    const controller = new AbortController();
    aviationStockController = controller;
    aviationStockGame.loading = true;
    aviationStockGame.message = "Loading historical price data…";
    $("aviation-stock-feedback").textContent = aviationStockGame.message;
    $("aviation-stock-rise").disabled = true;
    $("aviation-stock-fall").disabled = true;
    $("aviation-stock-next").disabled = true;
    try {
      const response = await fetch(`/api/games/aviation-stocks/${encodeURIComponent(aviationStockGame.companyId)}`, {
        signal: controller.signal
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Market data returned HTTP ${response.status}`);
      if (requestId !== aviationStockGame.requestId) return;
      if (!Array.isArray(data.prices) || data.prices.length < aviationStockWindowSize + 2) {
        throw new Error("There is not enough price history to start this round.");
      }
      aviationStockGame.company = data.company;
      aviationStockGame.dataType = data.dataType;
      aviationStockGame.sourceLabel = data.sourceLabel;
      aviationStockGame.dataLabel = data.dataLabel;
      aviationStockGame.prices = data.prices;
      aviationStockGame.loaded = true;
      startAviationStockRound();
    } catch (error) {
      if (error.name === "AbortError" || requestId !== aviationStockGame.requestId) return;
      console.error("Could not load aviation stock-game prices.", error);
      aviationStockGame.message = error.message || "Price data could not be loaded.";
      $("aviation-stock-feedback").textContent = aviationStockGame.message;
      $("aviation-stock-data-label").textContent = "PRICE DATA UNAVAILABLE";
      $("aviation-stock-source").textContent = "";
    } finally {
      if (requestId === aviationStockGame.requestId) {
        aviationStockGame.loading = false;
        aviationStockController = undefined;
        if (aviationStockGame.company && aviationStockGame.history.length) renderAviationStockGame();
      }
    }
  }
  function startAviationStockRound() {
    const lastStart = aviationStockGame.prices.length - aviationStockWindowSize - 1;
    if (lastStart < 0) {
      aviationStockGame.message = "There is not enough price history to start this round.";
      $("aviation-stock-feedback").textContent = aviationStockGame.message;
      return;
    }
    let startIndex = Math.floor(Math.random() * (lastStart + 1));
    if (lastStart > 0 && startIndex === aviationStockGame.startIndex) startIndex = (startIndex + 1) % (lastStart + 1);
    aviationStockGame.startIndex = startIndex;
    aviationStockGame.history = aviationStockGame.prices.slice(startIndex, startIndex + aviationStockWindowSize);
    aviationStockGame.nextPrice = aviationStockGame.prices[startIndex + aviationStockWindowSize];
    aviationStockGame.revealed = false;
    aviationStockGame.message = "Will the next closing price rise or fall?";
    renderAviationStockGame();
  }
  function stockSvgElement(name, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }
  function formatAviationStockPrice(value) {
    if (aviationStockGame.dataType === "simulated") return `SIM ${value.toFixed(2)}`;
    return new Intl.NumberFormat(undefined, {
      style: "currency", currency: aviationStockGame.company.currency, maximumFractionDigits: 2
    }).format(value);
  }
  function formatAviationStockDate(value) {
    return new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
      month: "short", day: "numeric", year: "2-digit", timeZone: "UTC"
    });
  }
  function renderAviationStockChart() {
    const svg = $("aviation-stock-chart");
    svg.replaceChildren();
    svg.classList.toggle("simulated", aviationStockGame.dataType === "simulated");
    const history = aviationStockGame.history;
    if (!history.length) return;
    const revealed = aviationStockGame.revealed && aviationStockGame.nextPrice;
    const values = history.map((point) => point.close);
    const minimum = Math.min(...values);
    const maximum = Math.max(...values);
    const padding = Math.max((maximum - minimum) * 0.15, values[values.length - 1] * 0.015, 0.01);
    const lowerBound = minimum - padding;
    const upperBound = maximum + padding;
    const left = 78, right = 748, top = 16, bottom = 214;
    const xAt = (index) => left + index / aviationStockWindowSize * (right - left);
    const yAt = (value) => bottom - (value - lowerBound) / (upperBound - lowerBound) * (bottom - top);
    for (let index = 0; index < 3; index += 1) {
      const ratio = index / 2;
      const y = top + ratio * (bottom - top);
      const value = upperBound - ratio * (upperBound - lowerBound);
      svg.append(
        stockSvgElement("line", { x1: left, y1: y, x2: right, y2: y, class: "aviation-stock-gridline" }),
        stockSvgElement("text", { x: 3, y: y + 3, class: "aviation-stock-axis-label" })
      );
      svg.lastChild.textContent = formatAviationStockPrice(value);
    }
    const points = history.map((point, index) => [xAt(index), yAt(point.close)]);
    const linePath = points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
    const areaPath = `${linePath} L${points[points.length - 1][0].toFixed(2)} ${bottom} L${points[0][0].toFixed(2)} ${bottom} Z`;
    svg.append(
      stockSvgElement("path", { d: areaPath, class: "aviation-stock-area" }),
      stockSvgElement("path", { d: linePath, class: "aviation-stock-line" }),
      stockSvgElement("circle", { cx: points[points.length - 1][0], cy: points[points.length - 1][1], r: 3.5, class: "aviation-stock-point" })
    );
    if (revealed) {
      const nextX = xAt(aviationStockWindowSize);
      const nextY = yAt(aviationStockGame.nextPrice.close);
      svg.append(
        stockSvgElement("path", {
          d: `M${points[points.length - 1][0].toFixed(2)} ${points[points.length - 1][1].toFixed(2)} L${nextX.toFixed(2)} ${nextY.toFixed(2)}`,
          pathLength: 1,
          class: "aviation-stock-reveal-line"
        }),
        stockSvgElement("circle", { cx: nextX, cy: nextY, r: 4.5, class: "aviation-stock-reveal-point" })
      );
    }
    const companyName = aviationStockGame.company?.name || "Aviation company";
    svg.setAttribute("aria-label", `${companyName} ${aviationStockGame.dataType} closing-price chart`);
    $("aviation-stock-start-date").textContent = formatAviationStockDate(history[0].date);
    $("aviation-stock-end-date").textContent = formatAviationStockDate(
      revealed ? aviationStockGame.nextPrice.date : history[history.length - 1].date
    );
  }
  function renderAviationStockGame() {
    const game = aviationStockGame;
    if (!game.company) return;
    $("aviation-stock-score").textContent = String(game.score);
    $("aviation-stock-rounds").textContent = String(game.rounds);
    $("aviation-stock-company-name").textContent = game.company.name;
    $("aviation-stock-ticker").textContent = game.company.listed
      ? `${game.company.ticker} · ${game.company.exchange} · ${game.company.currency}`
      : `${game.company.name} · not independently traded`;
    $("aviation-stock-data-label").textContent = game.dataLabel;
    $("aviation-stock-data-label").classList.toggle("simulated", game.dataType === "simulated");
    $("aviation-stock-source").textContent = game.sourceLabel;
    $("aviation-stock-current-price").textContent =
      `${formatAviationStockPrice(game.history[game.history.length - 1].close)} · closing price`;
    $("aviation-stock-feedback").textContent = game.message;
    $("aviation-stock-feedback").classList.toggle("correct", game.revealed && game.lastCorrect);
    $("aviation-stock-feedback").classList.toggle("incorrect", game.revealed && !game.lastCorrect);
    $("aviation-stock-rise").disabled = game.revealed || game.loading;
    $("aviation-stock-fall").disabled = game.revealed || game.loading;
    $("aviation-stock-next").disabled = !game.revealed;
    $("aviation-stock-next").textContent = "Next prediction";
    renderAviationStockChart();
  }
  function predictAviationStock(direction) {
    const game = aviationStockGame;
    if (!game.company || game.revealed || !game.history.length || !game.nextPrice) return;
    const previousPrice = game.history[game.history.length - 1].close;
    const nextPrice = game.nextPrice.close;
    const outcome = nextPrice > previousPrice ? "rise" : nextPrice < previousPrice ? "fall" : "flat";
    game.revealed = true;
    game.rounds += 1;
    game.lastCorrect = outcome === direction;
    if (game.lastCorrect) game.score += 1;
    const changePercent = Math.abs((nextPrice - previousPrice) / previousPrice * 100);
    game.message = outcome === "flat"
      ? "The next closing price was unchanged · no point awarded."
      : `${game.lastCorrect ? "Correct" : "Not quite"} · ${game.company.name} ${outcome === "rise" ? "rose" : "fell"} ${changePercent.toFixed(2)}% at the next close.`;
    renderAviationStockGame();
  }
  function restartAviationStockGame() {
    aviationStockGame.score = 0;
    aviationStockGame.rounds = 0;
    aviationStockGame.startIndex = -1;
    aviationStockGame.lastCorrect = false;
    if (aviationStockGame.prices.length) startAviationStockRound();
    else {
      $("aviation-stock-score").textContent = "0";
      $("aviation-stock-rounds").textContent = "0";
      loadAviationStockData();
    }
  }
  function loadSpotifyEmbed() {
    const input = $("spotify-link");
    const match = input.value.trim().match(/^https:\/\/open\.spotify\.com\/(track|album|playlist|show|episode)\/([A-Za-z0-9]+)(?:[?#].*)?$/i);
    if (!match) {
      showMessage("Paste a Spotify track, album, playlist, show or episode link.");
      return;
    }
    spotifyUri = `spotify:${match[1].toLowerCase()}:${match[2]}`;
    setNowPlaying("Spotify", "", false);
    $("spotify-entry").classList.add("hidden");
    $("spotify-edit").classList.remove("hidden");
    $("spotify-embed").classList.remove("hidden");
    if (spotifyIframeApi) {
      createSpotifyPlayer(spotifyIframeApi);
      return;
    }
    window.onSpotifyIframeApiReady = (api) => {
      spotifyIframeApi = api;
      createSpotifyPlayer(api);
    };
    if (!document.querySelector('script[data-spotify-iframe-api]')) {
      const script = document.createElement("script");
      script.src = "https://open.spotify.com/embed/iframe-api/v1";
      script.async = true;
      script.dataset.spotifyIframeApi = "true";
      script.addEventListener("error", () => {
        const embed = $("spotify-embed");
        let mount = $("spotify-player");
        if (!mount) {
          mount = el("div");
          mount.id = "spotify-player";
          embed.replaceChildren(mount);
        }
        const frame = document.createElement("iframe");
        frame.title = "Spotify player";
        frame.loading = "lazy";
        frame.allow = "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture";
        const [, type, id] = spotifyUri.split(":");
        frame.src = `https://open.spotify.com/embed/${type}/${id}`;
        mount.replaceChildren(frame);
      }, { once: true });
      document.head.append(script);
    }
  }
  function createSpotifyPlayer(api) {
    const embed = $("spotify-embed");
    let mount = $("spotify-player");
    if (!mount) {
      mount = el("div");
      mount.id = "spotify-player";
      embed.replaceChildren(mount);
    } else {
      mount.replaceChildren();
    }
    spotifyController?.destroy?.();
    api.createController(mount, { uri: spotifyUri, width: "100%", height: 152 }, (controller) => {
      spotifyController = controller;
      controller.addListener("playback_update", (event) => {
        const paused = event.data?.isPaused !== false;
        const title = event.data?.track?.name || "Spotify";
        setNowPlaying("Spotify", title, !paused);
      });
    });
  }
  async function loadIncidents(refresh = false) {
    const list = $("incident-list");
    list.replaceChildren(el("div", "empty-row", "Loading recent aviation reports…"));
    try {
      const response = await fetch(`/api/incidents${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Incident feed returned HTTP ${response.status}`);
      if (!data.incidents?.length) throw new Error("No recent incident reports were returned.");
      incidentReports = data.incidents;
      renderIncidentReports();
      if (data.stale) showMessage("Showing cached Aviation Herald reports; a refresh will be retried.");
    } catch (error) {
      console.error("Unable to load aviation incidents.", error);
      const retry = el("div", "empty-row", "The external incident feed is temporarily unavailable.");
      list.replaceChildren(retry);
    }
  }
  function renderIncidentReports() {
    const list = $("incident-list");
    const severityRank = { Critical: 4, High: 3, Moderate: 2, Report: 1 };
    const reports = [...incidentReports].sort((a, b) => {
      if (incidentSort === "severity") return (severityRank[b.severity] || 0) - (severityRank[a.severity] || 0) || (b.occurrenceTime || 0) - (a.occurrenceTime || 0);
      if (incidentSort === "type") return String(a.aircraftType || "").localeCompare(String(b.aircraftType || ""));
      if (incidentSort === "location") return String(a.location || "").localeCompare(String(b.location || ""));
      return (b.occurrenceTime || 0) - (a.occurrenceTime || 0);
    });
    list.replaceChildren(...reports.map((incident) => {
        const card = el("article", "incident-card info-card");
        const headline = el("div", "incident-headline");
        if (incident.severity) headline.append(el("span", `incident-severity severity-${String(incident.severity).toLowerCase()}`, incident.severity));
        card.append(headline, el("h3", "", incident.title));
        if (incident.aircraftType || incident.location) {
          const details = el("div", "incident-details");
          if (incident.aircraftType) details.append(el("span", "", incident.aircraftType));
          if (incident.location) details.append(el("span", "", incident.location));
          card.append(details);
        }
        card.append(el("p", "", incident.summary || "Open the source for report details."));
        const link = el("a", "external-feed-link", "Read report ↗");
        link.href = incident.link;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        card.append(link);
        return card;
      }));
  }
  function configureQuizPlayers() {
    const count = Number($("quiz-player-count").value) || 1;
    const names = [...$("quiz-player-names").querySelectorAll("input")].map((input) => input.value.trim());
    const previous = [...quizPlayers];
    quizPlayers.splice(0, quizPlayers.length, ...Array.from({ length: count }, (_value, index) => ({
      name: names[index] || settings.quizNames?.[index] || previous[index]?.name || `Player ${index + 1}`,
      score: previous[index]?.score || 0
    })));
    $("quiz-player-names").replaceChildren(...quizPlayers.map((player, index) => {
      const label = el("label", "quiz-name-field", `Player ${index + 1}`);
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 24;
      input.value = player.name;
      input.setAttribute("aria-label", `Player ${index + 1} name`);
      input.addEventListener("input", () => {
        player.name = input.value.trim() || `Player ${index + 1}`;
        settings.quizNames = quizPlayers.map((item) => item.name);
        saveSettings();
        renderQuizScoreboard();
        updateQuizTurnLabel();
      });
      label.append(input);
      return label;
    }));
    settings.quizNames = quizPlayers.map((player) => player.name);
    renderQuizScoreboard();
    startQuizRound();
  }
  function renderQuizScoreboard(showWinner = false) {
    const scoreboard = $("quiz-scoreboard");
    scoreboard.replaceChildren(...quizPlayers.map((player, index) => {
      const item = el("div", `quiz-player-score${index === quizPlayerIndex ? " active" : ""}`);
      item.append(el("span", "", player.name), el("strong", "", String(player.score)));
      return item;
    }));
    if (showWinner && quizPlayers.length) {
      const highestScore = Math.max(...quizPlayers.map((player) => player.score));
      const winners = quizPlayers.filter((player) => player.score === highestScore);
      scoreboard.append(el("div", "quiz-winner", winners.length === 1
        ? `${winners[0].name} leads with ${highestScore} point${highestScore === 1 ? "" : "s"}`
        : `Tie at ${highestScore} point${highestScore === 1 ? "" : "s"}`));
    }
  }
  function updateQuizTurnLabel() {
    const player = quizPlayers[quizPlayerIndex];
    $("quiz-turn-label").textContent = player ? `${player.name.toUpperCase()} · ${quizPlayerIndex + 1}/${quizPlayers.length}` : "";
  }
  function startAirportQuiz() {
    currentQuizMode = $("quiz-mode").value;
    startQuizRound();
  }
  function startQuizRound() {
    if (!quizPlayers.length) {
      configureQuizPlayers();
      return;
    }
    quizPlayerIndex = 0;
    quizPendingScores = Array(quizPlayers.length).fill(0);
    const level = $("quiz-difficulty").value;
    const source = currentQuizMode === "airline" ? quizAirports : airportQuestionPool;
    const available = source.filter((airport) => airport[currentQuizMode]);
    const pool = available.filter((airport) => level === "easy" ? airport.difficulty === "major"
      : level === "medium" ? airport.difficulty !== "obscure"
        : level === "extreme" ? airport.difficulty === "obscure" : true);
    if (!pool.length) pool.push(...available);
    const shared = pool[Math.floor(Math.random() * pool.length)];
    quizRoundAirports = quizPlayers.map(() => $("quiz-same-question").checked
      ? shared
      : pool[Math.floor(Math.random() * pool.length)]);
    showQuizQuestion();
  }
  function showQuizQuestion() {
    clearInterval(quizTimer);
    $("quiz-next").classList.remove("active");
    const airport = quizRoundAirports[quizPlayerIndex];
    if (!airport) return;
    currentQuizMode = $("quiz-mode").value;
    $("quiz-region").textContent = airport.country.toUpperCase();
    $("quiz-airport-name").textContent = airport.name;
    $("quiz-airport-clue").textContent = currentQuizMode === "airline"
      ? `Which airline is most closely associated with ${airport.iata}?`
      : `Identify the ${currentQuizMode.toUpperCase()} code for this airport.`;
    $("quiz-feedback").textContent = "";
    $("quiz-options").replaceChildren();
    $("quiz-next").classList.add("hidden");
    $("quiz-timer").classList.toggle("hidden", !$("quiz-timer-enabled").checked);
    updateQuizTurnLabel();
    const correct = airport[currentQuizMode];
    const level = $("quiz-difficulty").value;
    const source = currentQuizMode === "airline" ? quizAirports : airportQuestionPool;
    const pool = source.filter((item) => item[currentQuizMode] && (level === "easy" ? item.difficulty === "major"
      : level === "medium" ? item.difficulty !== "obscure"
        : level === "extreme" ? item.difficulty === "obscure" : true));
    const distractors = [...new Set(pool.map((item) => item[currentQuizMode]).filter((answer) => answer && answer !== correct))];
    const choices = shuffle([correct, ...shuffle(distractors).slice(0, 3)]);
    for (const answer of choices) {
      const button = el("button", "quiz-choice", answer);
      button.type = "button";
      button.addEventListener("click", () => answerQuiz(answer, correct));
      $("quiz-options").append(button);
    }
    if ($("quiz-timer-enabled").checked) {
      quizSeconds = Number($("quiz-time-limit").value) || 20;
      $("quiz-timer").textContent = String(quizSeconds);
      quizTimer = setInterval(() => {
        quizSeconds -= 1;
        $("quiz-timer").textContent = String(quizSeconds);
        if (quizSeconds <= 0) answerQuiz("", correct, true);
      }, 1000);
    }
    renderQuizScoreboard();
  }
  function answerQuiz(answer, correct, timedOut = false) {
    if ($("quiz-next").classList.contains("active")) return;
    clearInterval(quizTimer);
    $("quiz-next").classList.add("active");
    const right = answer === correct;
    quizPendingScores[quizPlayerIndex] = right ? 1 : 0;
    $("quiz-feedback").textContent = timedOut ? `Time's up — the answer is ${correct}.`
      : right ? "Correct — +1 point." : `Not quite — the answer is ${correct}.`;
    $("quiz-feedback").classList.toggle("correct", right);
    $("quiz-feedback").classList.toggle("incorrect", !right);
    $("quiz-options").querySelectorAll("button").forEach((choice) => {
      choice.disabled = true;
      if (choice.textContent === correct) choice.classList.add("correct-answer");
    });
    const finalPlayer = quizPlayerIndex === quizPlayers.length - 1;
    if (finalPlayer) {
      quizPlayers.forEach((player, index) => { player.score += quizPendingScores[index] || 0; });
    }
    $("quiz-next").textContent = finalPlayer ? "Next round" : "Next player";
    $("quiz-next").classList.remove("hidden");
    renderQuizScoreboard(finalPlayer);
  }
  function advanceQuiz() {
    if (!$("quiz-next").classList.contains("active")) return;
    if (quizPlayerIndex < quizPlayers.length - 1) {
      quizPlayerIndex += 1;
      showQuizQuestion();
    } else {
      startQuizRound();
    }
    $("quiz-next").classList.remove("active");
  }

  function resizeFlightGame() {
    const canvas = $("flight-game-canvas");
    if (!canvas) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const previousWidth = flightGame.width;
    const previousHeight = flightGame.height;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (previousWidth && previousHeight) {
      flightGame.y *= height / previousHeight;
      flightGame.pipes.forEach((pipe) => {
        pipe.x *= width / previousWidth;
        pipe.gapY *= height / previousHeight;
      });
    } else {
      flightGame.y = height / 2;
    }
    flightGame.width = width;
    flightGame.height = height;
    drawFlightGame();
  }

  function drawFlightGame() {
    const canvas = $("flight-game-canvas");
    if (!canvas || !flightGame.width || !flightGame.height) return;
    const context = canvas.getContext("2d");
    const style = getComputedStyle(canvas);
    const width = flightGame.width;
    const height = flightGame.height;
    const planeX = width * 0.24;
    const pipeWidth = Math.max(42, Math.min(62, width * 0.12));
    const gap = Math.min(height * 0.46, Math.max(105, height * 0.34));
    const planeRadius = 10;
    context.clearRect(0, 0, width, height);
    context.fillStyle = style.getPropertyValue("--panel-2").trim();
    context.fillRect(0, 0, width, height);
    context.strokeStyle = style.getPropertyValue("--line").trim();
    context.lineWidth = 1;
    context.setLineDash([3, 8]);
    context.beginPath();
    context.moveTo(0, height / 2);
    context.lineTo(width, height / 2);
    context.stroke();
    context.setLineDash([]);
    for (const pipe of flightGame.pipes) {
      const topHeight = pipe.gapY - gap / 2;
      const bottomY = pipe.gapY + gap / 2;
      context.fillStyle = style.getPropertyValue("--panel").trim();
      context.strokeStyle = style.getPropertyValue("--line").trim();
      context.fillRect(pipe.x, 0, pipeWidth, topHeight);
      context.strokeRect(pipe.x + 0.5, 0.5, pipeWidth - 1, topHeight - 1);
      context.fillRect(pipe.x, bottomY, pipeWidth, height - bottomY);
      context.strokeRect(pipe.x + 0.5, bottomY + 0.5, pipeWidth - 1, height - bottomY - 1);
      context.fillStyle = style.getPropertyValue("--line").trim();
      context.fillRect(pipe.x - 3, topHeight - 5, pipeWidth + 6, 5);
      context.fillRect(pipe.x - 3, bottomY, pipeWidth + 6, 5);
    }
    context.save();
    context.translate(planeX, flightGame.y);
    context.rotate(Math.PI / 2 + Math.max(-0.55, Math.min(0.8, flightGame.velocity / Math.max(height, 1))));
    context.scale(1.15, 1.15);
    context.translate(-12, -12);
    context.fillStyle = style.getPropertyValue("--accent").trim();
    context.fill(flightGamePlanePath);
    context.restore();
    if (flightGame.status !== "running") {
      context.fillStyle = style.getPropertyValue("--text").trim();
      context.textAlign = "center";
      context.font = "600 13px 'DM Sans', sans-serif";
      context.fillText(flightGame.status === "over" ? "Flight ended" : "Ready for takeoff", width / 2, height / 2 - 8);
      context.fillStyle = style.getPropertyValue("--muted").trim();
      context.font = "11px 'DM Sans', sans-serif";
      context.fillText(flightGame.status === "over" ? "Restart to fly again" : "Tap or press Space to fly", width / 2, height / 2 + 13);
    }
    $("flight-game-score").textContent = String(flightGame.score);
    $("flight-game-restart").textContent = flightGame.status === "running" ? "Restart flight" : flightGame.status === "over" ? "Fly again" : "Start flight";
  }

  function queueFlightGameFrame() {
    if (flightGame.status === "running" && !collisionSession && $("games-page").classList.contains("active") && !flightGameFrame) {
      flightGameFrame = requestAnimationFrame(updateFlightGame);
    }
  }

  function setFlightGamePartyLobbyStatus(message, isError = false) {
    const status = $("flight-game-party-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", isError);
  }
  function setFlightGamePartySessionStatus(message) {
    const status = $("flight-game-party-session-status");
    if (status.textContent !== message) status.textContent = message;
  }
  function renderFlightGameParty(state) {
    if (!flightGameParty.session) return;
    flightGameParty.session.state = state;
    $("flight-game-party-count").textContent = `${state.players.length}/${state.maxPlayers} PILOTS`;
    const players = [...state.players].sort((first, second) =>
      second.bestScore - first.bestScore || second.score - first.score || first.name.localeCompare(second.name));
    $("flight-game-party-scoreboard").replaceChildren(...players.map((player) => {
      const row = el("div", `collision-score-row${player.id === state.you ? " you" : ""}`);
      const identity = el("div", "collision-score-identity");
      const name = el("span", "", player.name);
      const status = player.status === "flying" ? `FLYING · ${player.score}`
        : player.status === "crashed" ? `CRASHED · ${player.score}` : "READY";
      identity.append(name, el("small", "", status));
      row.append(identity, el("span", "collision-score-value", `BEST ${player.bestScore}`));
      return row;
    }));
    setFlightGamePartySessionStatus(players.length === 1
      ? `Party ${state.roomCode} · waiting for more pilots to join.`
      : `Party ${state.roomCode} · best scores update as pilots fly.`);
  }
  function scheduleFlightGamePartyPoll(delay = flightGamePartyPollIntervalMs) {
    clearTimeout(flightGameParty.pollTimer);
    if (!flightGameParty.session) return;
    flightGameParty.pollTimer = setTimeout(pollFlightGameParty, delay);
  }
  async function pollFlightGameParty() {
    const session = flightGameParty.session;
    if (!session) return;
    flightGameParty.pollTimer = 0;
    try {
      const state = await collisionApi(`/api/games/gap/rooms/${encodeURIComponent(session.roomId)}`, {
        token: session.token
      });
      if (flightGameParty.session !== session) return;
      flightGameParty.pollBackoff = 0;
      renderFlightGameParty(state);
    } catch (error) {
      if (flightGameParty.session !== session) return;
      if (error.code === "room_not_found" || error.code === "game_session_invalid") {
        exitFlightGameParty(false, error.message);
        return;
      }
      console.error("Gap flight party connection was interrupted.", error);
      setFlightGamePartySessionStatus("Connection interrupted · reconnecting…");
      flightGameParty.pollBackoff = Math.min(flightGameParty.pollBackoff ? flightGameParty.pollBackoff * 2 : 600, 5000);
    } finally {
      if (flightGameParty.session === session) {
        scheduleFlightGamePartyPoll(flightGameParty.pollBackoff || flightGamePartyPollIntervalMs);
      }
    }
  }
  function reportFlightGamePartyRun(status, score = flightGame.score) {
    const session = flightGameParty.session;
    if (!session) return;
    const update = flightGameParty.syncQueue.then(async () => {
      if (flightGameParty.session !== session) return;
      const state = await collisionApi(`/api/games/gap/rooms/${encodeURIComponent(session.roomId)}/run`, {
        method: "POST", token: session.token, body: { score, status }
      });
      if (flightGameParty.session === session) {
        flightGameParty.pollBackoff = 0;
        renderFlightGameParty(state);
      }
    });
    flightGameParty.syncQueue = update.catch((error) => {
      if (flightGameParty.session !== session) return;
      if (error.code === "room_not_found" || error.code === "game_session_invalid") {
        exitFlightGameParty(false, error.message);
      } else {
        console.error("Could not update the Gap flight party score.", error);
        setFlightGamePartySessionStatus("Score sync interrupted · retrying with the next update.");
      }
    });
  }
  function beginFlightGameParty(result) {
    const state = result.state;
    flightGameParty.session = { roomId: state.roomId, roomCode: state.roomCode, token: result.token, state };
    $("flight-game-party-lobby").classList.add("hidden");
    $("flight-game-party-session").classList.remove("hidden");
    $("flight-game-party-code").textContent = state.roomCode;
    const invite = new URL(location.href);
    invite.search = "";
    invite.searchParams.set("gapRoom", state.roomCode);
    invite.hash = "gap-flight";
    $("flight-game-invite-link").value = invite.toString();
    renderFlightGameParty(state);
    scheduleFlightGamePartyPoll(0);
    if (flightGame.status === "running") reportFlightGamePartyRun("flying");
    else if (flightGame.status === "over") reportFlightGamePartyRun("crashed");
  }
  async function startFlightGameParty(endpoint) {
    const buttons = [$("flight-game-party-create"), $("flight-game-party-join")];
    buttons.forEach((button) => { button.disabled = true; });
    setFlightGamePartyLobbyStatus("Connecting to the party server…");
    try {
      const result = await collisionApi(endpoint, {
        method: "POST",
        body: { name: $("flight-game-pilot-name").value.trim() }
      });
      beginFlightGameParty(result);
    } catch (error) {
      console.error("Could not start the Gap flight party.", error);
      setFlightGamePartyLobbyStatus(error.message || "The party could not start. Please try again.", true);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }
  function exitFlightGameParty(notifyServer = true, lobbyMessage = "You left the party.") {
    const session = flightGameParty.session;
    if (!session) return;
    flightGameParty.session = null;
    clearTimeout(flightGameParty.pollTimer);
    flightGameParty.pollTimer = 0;
    flightGameParty.pollBackoff = 0;
    if (notifyServer) {
      collisionApi(`/api/games/gap/rooms/${encodeURIComponent(session.roomId)}/leave`, {
        method: "POST", token: session.token, body: {}, keepalive: true
      }).catch((error) => console.error("Could not send the Gap flight party leave notification.", error));
    }
    $("flight-game-party-session").classList.add("hidden");
    $("flight-game-party-lobby").classList.remove("hidden");
    $("flight-game-party-code-input").value = "";
    $("flight-game-party-scoreboard").replaceChildren();
    setFlightGamePartyLobbyStatus(lobbyMessage);
  }
  function startFlightGame() {
    resizeFlightGame();
    flightGame.status = "running";
    flightGame.score = 0;
    flightGame.velocity = 0;
    flightGame.y = flightGame.height / 2;
    flightGame.pipes = [];
    flightGame.lastTimestamp = 0;
    $("flight-game-status").textContent = "Flight in progress";
    drawFlightGame();
    reportFlightGamePartyRun("flying", 0);
    queueFlightGameFrame();
  }

  function flapFlightGame() {
    if (flightGame.status !== "running") startFlightGame();
    flightGame.velocity = -flightGame.height * 0.68;
    drawFlightGame();
  }

  function updateFlightGame(timestamp) {
    flightGameFrame = 0;
    if (!flightGame.width || collisionSession || !$("games-page").classList.contains("active") || flightGame.status !== "running") {
      flightGame.lastTimestamp = 0;
      return;
    }
    const delta = flightGame.lastTimestamp ? Math.min((timestamp - flightGame.lastTimestamp) / 1000, 0.04) : 0;
    flightGame.lastTimestamp = timestamp;
    const { width, height } = flightGame;
    const planeX = width * 0.24;
    const planeRadius = 10;
    const gap = Math.min(height * 0.46, Math.max(105, height * 0.34));
    const pipeWidth = Math.max(42, Math.min(62, width * 0.12));
    flightGame.velocity += height * 1.9 * delta;
    flightGame.y += flightGame.velocity * delta;
    if (!flightGame.pipes.length || flightGame.pipes[flightGame.pipes.length - 1].x < width * 0.37) {
      const margin = Math.max(25, height * 0.09);
      const lowest = margin + gap / 2;
      const highest = height - margin - gap / 2;
      flightGame.pipes.push({
        x: width + pipeWidth,
        gapY: lowest + Math.random() * Math.max(1, highest - lowest),
        scored: false
      });
    }
    const speed = Math.max(105, width * 0.34) * (1 + Math.min(flightGame.score, 20) * 0.015);
    for (const pipe of flightGame.pipes) {
      pipe.x -= speed * delta;
      if (!pipe.scored && pipe.x + pipeWidth < planeX) {
        pipe.scored = true;
        flightGame.score += 1;
        reportFlightGamePartyRun("flying", flightGame.score);
      }
      const overlapsPlane = pipe.x < planeX + planeRadius && pipe.x + pipeWidth > planeX - planeRadius;
      if (overlapsPlane && (flightGame.y - planeRadius < pipe.gapY - gap / 2 || flightGame.y + planeRadius > pipe.gapY + gap / 2)) {
        flightGame.status = "over";
      }
    }
    flightGame.pipes = flightGame.pipes.filter((pipe) => pipe.x + pipeWidth >= 0);
    if (flightGame.y < planeRadius || flightGame.y > height - planeRadius) flightGame.status = "over";
    if (flightGame.status === "over") {
      $("flight-game-status").textContent = `Flight over · Score ${flightGame.score}`;
      flightGame.lastTimestamp = 0;
      drawFlightGame();
      reportFlightGamePartyRun("crashed", flightGame.score);
      return;
    }
    drawFlightGame();
    queueFlightGameFrame();
  }

  async function collisionApi(path, { method = "GET", token = "", body, keepalive = false } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(path, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(keepalive ? { keepalive: true } : {}),
      cache: "no-store"
    });
    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error(`Game service returned an invalid response (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const failure = new Error(result.error?.message || `Game service returned HTTP ${response.status}.`);
      failure.code = result.error?.code;
      failure.availableColors = result.error?.availableColors;
      throw failure;
    }
    return result;
  }

  function collisionOrigin() {
    return {
      lat: Math.max(-84.8, Math.min(84.8, Number(settings.location.lat))),
      lon: Number(settings.location.lon)
    };
  }

  function setCollisionLobbyStatus(message, isError = false) {
    const status = $("collision-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function setCollisionSessionStatus(message) {
    const status = $("collision-session-status");
    if (status.textContent !== message) status.textContent = message;
  }

  function clearCollisionScoreFeedback() {
    clearTimeout(collisionScoreFeedbackTimer);
    collisionScoreFeedbackTimer = undefined;
    const feedback = $("collision-score-feedback");
    feedback.classList.remove("visible");
    feedback.textContent = "";
  }

  function showCollisionScoreFeedback(points, total) {
    const feedback = $("collision-score-feedback");
    feedback.textContent = `+${points} ${points === 1 ? "POINT" : "POINTS"} · SCORE ${total}`;
    feedback.classList.add("visible");
    clearTimeout(collisionScoreFeedbackTimer);
    collisionScoreFeedbackTimer = setTimeout(() => {
      feedback.classList.remove("visible");
      collisionScoreFeedbackTimer = undefined;
    }, 2200);
  }

  function updateCollisionColorOptions(availableColors) {
    const available = new Set((availableColors || []).map((color) => color.value));
    const select = $("collision-aircraft-color");
    for (const option of select.options) option.disabled = Boolean(availableColors) && !available.has(option.value);
    if (select.selectedOptions[0]?.disabled) {
      const firstAvailable = [...select.options].find((option) => !option.disabled);
      if (firstAvailable) select.value = firstAvailable.value;
    }
  }

  function unlockCollisionAchievement(id) {
    if (collisionAchievementsUnlocked.has(id)) return;
    collisionAchievementsUnlocked.add(id);
    writeLocalList(collisionAchievementKey, [...collisionAchievementsUnlocked]);
    renderCollisionAchievements();
  }

  function renderCollisionAchievements() {
    $("collision-achievement-grid").replaceChildren(...collisionAchievementDefinitions.map((achievement) => {
      const unlocked = collisionAchievementsUnlocked.has(achievement.id);
      const card = el("article", `collision-achievement${unlocked ? " unlocked" : ""}`);
      card.append(el("span", "collision-achievement-mark", unlocked ? "✓" : "·"));
      const content = el("div", "collision-achievement-copy");
      content.append(el("strong", "", achievement.title), el("span", "", achievement.detail));
      card.append(content);
      return card;
    }));
  }

  function collisionCoordinates(origin, x, y) {
    const latitude = origin.lat + (500 - y) * collisionWorldSpanMeters / 1000 / 111_320;
    const longitudeScale = Math.max(0.08, Math.cos(origin.lat * Math.PI / 180));
    const longitude = origin.lon + (x - 500) * collisionWorldSpanMeters / 1000 / (111_320 * longitudeScale);
    return [longitude, latitude];
  }

  function collisionWorldPosition(origin, longitude, latitude) {
    const longitudeScale = Math.max(0.08, Math.cos(origin.lat * Math.PI / 180));
    let longitudeDelta = longitude - origin.lon;
    if (longitudeDelta > 180) longitudeDelta -= 360;
    if (longitudeDelta < -180) longitudeDelta += 360;
    const movement = collisionSession.state.movement;
    return {
      x: Math.max(movement.boundary, Math.min(movement.worldSize - movement.boundary,
        500 + longitudeDelta * 111_320 * longitudeScale * 1000 / collisionWorldSpanMeters)),
      y: Math.max(movement.boundary, Math.min(movement.worldSize - movement.boundary,
        500 - (latitude - origin.lat) * 111_320 * 1000 / collisionWorldSpanMeters))
    };
  }

  function followCollisionPlayer() {
    if (!map || !collisionPrediction || map.isMoving()) return;
    const position = collisionCoordinates(
      collisionSession.state.origin,
      collisionPrediction.x,
      collisionPrediction.y
    );
    const screenPosition = map.project(position);
    const container = map.getContainer();
    const horizontalMargin = container.clientWidth * 0.25;
    const verticalMargin = container.clientHeight * 0.25;
    if (screenPosition.x < horizontalMargin || screenPosition.x > container.clientWidth - horizontalMargin ||
        screenPosition.y < verticalMargin || screenPosition.y > container.clientHeight - verticalMargin) {
      map.easeTo({ center: position, duration: 260, essential: true });
    }
  }

  function steerCollisionWithMouse(event) {
    if (!collisionSession || event.pointerType !== "mouse" || !map) return;
    const bounds = $("collision-map-stage").getBoundingClientRect();
    const coordinate = map.unproject([event.clientX - bounds.left, event.clientY - bounds.top]);
    collisionMouseTarget = collisionWorldPosition(collisionSession.state.origin, coordinate.lng, coordinate.lat);
    if (!collisionAnimationFrame) collisionAnimationFrame = requestAnimationFrame(animateCollisionAircraft);
  }

  function mountGameMap(origin, stage, bodyClass, zoom, isActive) {
    if (!map || !window.maplibregl) throw new Error("The live map is still loading. Try again in a moment.");
    const mapElement = $("map");
    const gameStages = [$("collision-map-stage"), $("atc-map-stage")];
    if (!gameStages.includes(mapElement.parentElement)) {
      collisionMapHome = mapElement.parentElement;
      const center = map.getCenter();
      collisionMapPreviousCamera = {
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch()
      };
    }
    requestController?.abort();
    clearTimeout(refreshDebounceTimer);
    document.body.classList.add(bodyClass);
    map.keyboard.disable();
    map.scrollZoom.disable();
    map.doubleClickZoom.disable();
    map.touchZoomRotate.disable();
    map.touchPitch.disable();
    map.boxZoom.disable();
    map.dragRotate.disable();
    map.dragPan.disable();
    setCollisionMapLayers(true);
    stage.append(mapElement);
    requestAnimationFrame(() => {
      if (!isActive()) return;
      map.resize();
      map.flyTo({ center: [origin.lon, origin.lat], zoom, bearing: 0, pitch: 0, duration: 750 });
    });
  }

  function restoreGameMap(bodyClass, removeMarkers) {
    removeMarkers();
    document.body.classList.remove(bodyClass);
    if (collisionMapHome && $("map").parentElement !== collisionMapHome) collisionMapHome.append($("map"));
    const previousCamera = collisionMapPreviousCamera;
    collisionMapPreviousCamera = null;
    requestAnimationFrame(() => {
      if (!map || collisionSession || atcSession ||
          [$("collision-map-stage"), $("atc-map-stage")].includes($("map").parentElement)) return;
      map.resize();
      if (previousCamera) map.jumpTo(previousCamera);
      map.keyboard.enable();
      map.scrollZoom.enable();
      map.doubleClickZoom.enable();
      map.touchZoomRotate.enable();
      map.touchPitch.enable();
      map.boxZoom.enable();
      map.dragRotate.enable();
      map.dragPan.enable();
      setCollisionMapLayers(false);
      renderAirportMarkers();
      renderAircraft();
      refreshAircraft();
    });
  }

  function mountCollisionMap(origin) {
    mountGameMap(origin, $("collision-map-stage"), "collision-game-active", 11.8, () => Boolean(collisionSession));
  }

  function restoreCollisionMap() {
    restoreGameMap("collision-game-active", removeCollisionMarkers);
  }

  function mountAtcMap(airport) {
    atcMapView = "approach";
    updateAtcMapViewButtons();
    mountGameMap({
      ...airport,
      lat: airport.mapLat ?? airport.lat,
      lon: airport.mapLon ?? airport.lon
    }, $("atc-map-stage"), "atc-game-active", atcMapZooms[atcMapView], () => Boolean(atcSession));
  }

  function restoreAtcMap() {
    restoreGameMap("atc-game-active", removeAtcMarkers);
  }

  function updateAtcMapViewButtons() {
    document.querySelectorAll("[data-atc-map-view]").forEach((button) => {
      const selected = button.dataset.atcMapView === atcMapView;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }

  function setAtcMapView(view) {
    if (!atcSession || !Object.prototype.hasOwnProperty.call(atcMapZooms, view)) return;
    atcMapView = view;
    updateAtcMapViewButtons();
    const airport = atcSession.state.airport;
    map?.easeTo({ center: atcMapCenter(airport), zoom: atcMapZooms[view], duration: 450 });
  }

  function atcMapCenter(airport) {
    return [airport.mapLon ?? airport.lon, airport.mapLat ?? airport.lat];
  }

  function collisionPlayerPositions(state) {
    return new Map(state.players.map((player) => [player.id, {
      x: player.x,
      y: player.y,
      heading: player.heading
    }]));
  }

  function animateCollisionAircraft(timestamp) {
    collisionAnimationFrame = 0;
    if (!collisionSession) return;
    const frame = collisionPositionFrame;
    let continueAnimation = false;
    if (frame) {
      const progress = Math.min(1, (timestamp - frame.startedAt) / frame.duration);
      for (const [id, marker] of collisionMarkers) {
        if (id === collisionPrediction?.id) continue;
        const destination = frame.to.get(id);
        if (!destination) continue;
        const start = frame.from.get(id) || destination;
        const headingDelta = ((destination.heading - start.heading + 540) % 360) - 180;
        marker.setLngLat(collisionCoordinates(
          collisionSession.state.origin,
          start.x + (destination.x - start.x) * progress,
          start.y + (destination.y - start.y) * progress
        ));
        marker.setRotation((start.heading + headingDelta * progress + 360) % 360);
      }
      if (progress < 1) continueAnimation = true;
      else collisionPositionFrame = null;
    }
    if (collisionPrediction) {
      const movement = collisionSession.state.movement;
      const deltaSeconds = Math.min(Math.max((timestamp - collisionPrediction.lastTimestamp) / 1000, 0), 0.05);
      collisionPrediction.lastTimestamp = timestamp;
      const input = collisionInputVector();
      let inputX = input.x;
      let inputY = input.y;
      const inputMagnitude = Math.hypot(inputX, inputY);
      if (inputMagnitude > 1) {
        inputX /= inputMagnitude;
        inputY /= inputMagnitude;
      }
      const acceleration = movement.acceleration * deltaSeconds;
      const approach = (current, target) => current < target
        ? Math.min(target, current + acceleration)
        : Math.max(target, current - acceleration);
      collisionPrediction.vx = approach(collisionPrediction.vx, inputX * movement.speed);
      collisionPrediction.vy = approach(collisionPrediction.vy, inputY * movement.speed);
      collisionPrediction.x += collisionPrediction.vx * deltaSeconds;
      collisionPrediction.y += collisionPrediction.vy * deltaSeconds;
      if (collisionPrediction.x < movement.boundary || collisionPrediction.x > movement.worldSize - movement.boundary) {
        collisionPrediction.x = Math.max(movement.boundary, Math.min(movement.worldSize - movement.boundary, collisionPrediction.x));
        collisionPrediction.vx *= -0.45;
      }
      if (collisionPrediction.y < movement.boundary || collisionPrediction.y > movement.worldSize - movement.boundary) {
        collisionPrediction.y = Math.max(movement.boundary, Math.min(movement.worldSize - movement.boundary, collisionPrediction.y));
        collisionPrediction.vy *= -0.45;
      }
      if (Math.hypot(collisionPrediction.vx, collisionPrediction.vy) > 2) {
        collisionPrediction.heading = (Math.atan2(collisionPrediction.vx, -collisionPrediction.vy) * 180 / Math.PI + 360) % 360;
      }
      const marker = collisionMarkers.get(collisionPrediction.id);
      if (marker) {
        marker.setLngLat(collisionCoordinates(collisionSession.state.origin, collisionPrediction.x, collisionPrediction.y));
        marker.setRotation(collisionPrediction.heading);
      }
      followCollisionPlayer();
      if (inputMagnitude > 0 || Math.hypot(collisionPrediction.vx, collisionPrediction.vy) > 0.5) continueAnimation = true;
    }
    if (continueAnimation) collisionAnimationFrame = requestAnimationFrame(animateCollisionAircraft);
  }

  function renderCollisionAircraft(state, previousState) {
    if (!map || !window.maplibregl) return;
    const livePlayers = new Set(state.players.map((player) => player.id));
    const previousPlayers = new Map(previousState.players.map((player) => [player.id, player]));
    for (const [id, marker] of collisionMarkers) {
      if (!livePlayers.has(id)) {
        marker.remove();
        collisionMarkers.delete(id);
      }
    }
    for (const player of state.players) {
      let marker = collisionMarkers.get(player.id);
      if (!marker) {
        const element = el("div", "collision-map-marker");
        element.setAttribute("role", "img");
        const isYou = player.id === state.you;
        const position = previousPlayers.get(player.id) || player;
        element.setAttribute("aria-label", `${player.name}${isYou ? ", you" : ""}, score ${player.score}`);
        const icon = el("span", "collision-map-icon");
        icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${aircraftIconPath}"/></svg>`;
        element.append(icon, el("span", "collision-map-name", isYou ? "You" : player.name));
        marker = new maplibregl.Marker({ element, anchor: "center", rotationAlignment: "map" })
          .setLngLat(collisionCoordinates(state.origin, position.x, position.y)).setRotation(position.heading).addTo(map);
        collisionMarkers.set(player.id, marker);
      }
      const element = marker.getElement();
      if (element.style.getPropertyValue("--aircraft-color") !== player.color) {
        element.style.setProperty("--aircraft-color", player.color);
      }
      const label = `${player.name}${player.id === state.you ? ", you" : ""}, score ${player.score}`;
      if (element.getAttribute("aria-label") !== label) element.setAttribute("aria-label", label);
    }
    const now = performance.now();
    collisionPositionFrame = {
      from: collisionPlayerPositions(previousState),
      to: collisionPlayerPositions(state),
      startedAt: now,
      duration: collisionLastSnapshotAt
        ? Math.min(240, Math.max(80, now - collisionLastSnapshotAt))
        : 160
    };
    collisionLastSnapshotAt = now;
    if (!collisionAnimationFrame) collisionAnimationFrame = requestAnimationFrame(animateCollisionAircraft);
  }

  function renderCollisionState(state) {
    if (!collisionSession || state.roomId !== collisionSession.roomId) return;
    const previousState = collisionSession.state;
    collisionSession.state = state;
    const players = state.players;
    const you = players.find((player) => player.id === state.you);
    if (!you) {
      endCollisionGame("Your pilot has left the room. Start or join another game.");
      return;
    }
    collisionPrediction = {
      id: you.id,
      x: you.x,
      y: you.y,
      vx: you.vx,
      vy: you.vy,
      heading: you.heading,
      lastTimestamp: performance.now()
    };
    if (you.score > collisionLastScore) {
      showCollisionScoreFeedback(you.score - collisionLastScore, you.score);
      unlockCollisionAchievement("first-impact");
      if (you.score >= 10) unlockCollisionAchievement("ten-points");
    }
    collisionLastScore = you.score;
    const sortedPlayers = [...players]
      .sort((first, second) => second.score - first.score || first.name.localeCompare(second.name))
    const scoreboardSignature = JSON.stringify(sortedPlayers.map((player) => [
      player.id, player.name, player.color, player.score, player.isAI, player.id === state.you
    ]));
    if (scoreboardSignature !== collisionScoreboardSignature) {
      collisionScoreboardSignature = scoreboardSignature;
      $("collision-scoreboard").replaceChildren(...sortedPlayers.map((player) => {
        const row = el("div", `collision-score-row${player.id === state.you ? " you" : ""}`);
        row.setAttribute("role", "listitem");
        const identity = el("span", "collision-score-identity");
        const swatch = el("span", "collision-score-swatch");
        swatch.style.backgroundColor = player.color;
        identity.append(swatch, el("span", "", player.id === state.you ? `${player.name} · You` : player.name));
        if (player.isAI) identity.append(el("small", "", "AI"));
        row.append(identity, el("strong", "collision-score-value", String(player.score)));
        return row;
      }));
    }
    setCollisionSessionStatus(state.mode === "solo"
      ? `You and ${players.filter((player) => player.isAI).length} autopilots · collide to score`
      : `${players.length} / ${state.maxPlayers} pilots connected`);
    renderCollisionAircraft(state, previousState);
  }

  function beginCollisionSession(result) {
    const state = result.state;
    if (!map) throw new Error("The live map is still loading. Try again in a moment.");
    collisionSession = {
      roomId: state.roomId,
      roomCode: state.roomCode,
      mode: state.mode,
      token: result.token,
      state
    };
    collisionLastScore = 0;
    collisionLastSnapshotAt = 0;
    collisionPrediction = null;
    collisionMouseTarget = null;
    collisionScoreboardSignature = "";
    clearCollisionScoreFeedback();
    collisionAchievementsUnlocked.add("first-flight");
    writeLocalList(collisionAchievementKey, [...collisionAchievementsUnlocked]);
    renderCollisionAchievements();
    $("collision-game-lobby").classList.add("hidden");
    $("collision-game-session").classList.remove("hidden");
    $("collision-mode-label").textContent = state.mode === "solo" ? "SINGLEPLAYER · AI" : "MULTIPLAYER · PRIVATE ROOM";
    $("collision-session-title").textContent = state.mode === "solo" ? "Fly against autopilots" : "Private aircraft room";
    $("collision-room-invite").classList.toggle("hidden", state.mode !== "multiplayer");
    if (state.roomCode) {
      $("collision-room-code-display").textContent = state.roomCode;
      const invite = new URL(location.href);
      invite.search = "";
      invite.searchParams.set("collisionRoom", state.roomCode);
      invite.hash = "aircraft-collision";
      $("collision-invite-link").value = invite.toString();
    }
    mountCollisionMap(state.origin);
    renderCollisionState(state);
    collisionPollBackoff = 0;
    scheduleCollisionPoll(0);
  }

  async function startCollisionGame(endpoint) {
    const buttons = [$("collision-solo-start"), $("collision-room-create"), $("collision-room-join")];
    if (atcSession) {
      setCollisionLobbyStatus("Exit the active ATC simulator before starting another map game.", true);
      return;
    }
    if (!map) {
      setCollisionLobbyStatus("The live map is still loading. Try again in a moment.", true);
      return;
    }
    updateCollisionColorOptions(null);
    buttons.forEach((button) => { button.disabled = true; });
    setCollisionLobbyStatus("Connecting to the game server…");
    try {
      const body = {
        name: $("collision-player-name").value.trim(),
        color: $("collision-aircraft-color").value,
        origin: collisionOrigin()
      };
      const result = await collisionApi(endpoint, { method: "POST", body });
      beginCollisionSession(result);
    } catch (error) {
      if (error.availableColors) updateCollisionColorOptions(error.availableColors);
      console.error("Could not start the aircraft collision game.", error);
      setCollisionLobbyStatus(error.message || "The game could not start. Please try again.", true);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  function roomCodeFromInput(value, queryParameter = "collisionRoom") {
    const trimmed = value.trim();
    let code = trimmed;
    if (trimmed.includes("://") || trimmed.includes("?")) {
      try {
        const invite = new URL(trimmed, location.href);
        code = invite.searchParams.get(queryParameter) || "";
      } catch (error) {
        throw new Error("Enter a valid room code or invitation link.");
      }
    }
    code = String(code).trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw new Error("Room codes contain six letters or numbers.");
    return code;
  }

  function scheduleCollisionPoll(delay = collisionPollIntervalMs) {
    clearTimeout(collisionPollTimer);
    if (!collisionSession) return;
    collisionPollTimer = setTimeout(pollCollisionRoom, delay);
  }

  function requestCollisionPoll() {
    if (!collisionSession) return;
    if (!collisionAnimationFrame) collisionAnimationFrame = requestAnimationFrame(animateCollisionAircraft);
    if (collisionPollBackoff) {
      collisionPollPending = true;
      return;
    }
    if (collisionPollInFlight) {
      collisionPollPending = true;
      return;
    }
    scheduleCollisionPoll(0);
  }

  function collisionInputVector() {
    if (collisionMouseTarget && collisionPrediction) {
      const dx = collisionMouseTarget.x - collisionPrediction.x;
      const dy = collisionMouseTarget.y - collisionPrediction.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= 20) {
        collisionMouseTarget = null;
      } else {
        return { x: dx / distance, y: dy / distance };
      }
    }
    const horizontal = Number(collisionHeldDirections.has("right")) - Number(collisionHeldDirections.has("left"));
    const vertical = Number(collisionHeldDirections.has("down")) - Number(collisionHeldDirections.has("up"));
    return { x: horizontal, y: vertical };
  }

  async function pollCollisionRoom() {
    if (!collisionSession) return;
    collisionPollTimer = undefined;
    if (collisionPollInFlight) {
      collisionPollPending = true;
      return;
    }
    const session = collisionSession;
    collisionPollInFlight = true;
    try {
      const state = await collisionApi(`/api/games/collision/rooms/${encodeURIComponent(session.roomId)}/step`, {
        method: "POST",
        token: session.token,
        body: { input: collisionInputVector() }
      });
      if (collisionSession !== session) return;
      collisionPollBackoff = 0;
      renderCollisionState(state);
    } catch (error) {
      if (collisionSession !== session) return;
      if (error.code === "room_not_found" || error.code === "game_session_invalid") {
        endCollisionGame(error.message);
        return;
      }
      console.error("Aircraft collision game connection was interrupted.", error);
      setCollisionSessionStatus("Connection interrupted · reconnecting…");
      collisionPollBackoff = Math.min(collisionPollBackoff ? collisionPollBackoff * 2 : 500, 5000);
    } finally {
      collisionPollInFlight = false;
      if (collisionSession === session) {
        const nextDelay = collisionPollPending && !collisionPollBackoff ? 0 : collisionPollBackoff || collisionPollIntervalMs;
        collisionPollPending = false;
        scheduleCollisionPoll(nextDelay);
      } else if (collisionSession && collisionPollPending) {
        collisionPollPending = false;
        scheduleCollisionPoll(0);
      } else {
        collisionPollPending = false;
      }
    }
  }

  function removeCollisionMarkers() {
    for (const marker of collisionMarkers.values()) marker.remove();
    collisionMarkers.clear();
  }

  function exitCollisionGame(notifyServer = true, lobbyMessage = "You left the room.") {
    if (!collisionSession) return;
    const session = collisionSession;
    collisionSession = null;
    clearTimeout(collisionPollTimer);
    collisionPollTimer = undefined;
    collisionPollPending = false;
    cancelAnimationFrame(collisionAnimationFrame);
    collisionAnimationFrame = 0;
    collisionPositionFrame = null;
    collisionPrediction = null;
    collisionMouseTarget = null;
    collisionLastSnapshotAt = 0;
    clearCollisionScoreFeedback();
    collisionHeldDirections.clear();
    if (notifyServer) {
      collisionApi(`/api/games/collision/rooms/${encodeURIComponent(session.roomId)}/leave`, {
        method: "POST", token: session.token, body: {}, keepalive: true
      }).catch((error) => console.error("Could not send the game-room leave notification.", error));
    }
    $("collision-game-session").classList.add("hidden");
    $("collision-game-lobby").classList.remove("hidden");
    $("collision-room-code").value = "";
    setCollisionLobbyStatus(lobbyMessage);
    updateCollisionColorOptions(null);
    restoreCollisionMap();
    queueFlightGameFrame();
  }

  function setAtcLobbyStatus(message, isError = false) {
    const status = $("atc-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function setAtcSessionStatus(message) {
    const status = $("atc-session-status");
    if (status.textContent !== message) status.textContent = message;
  }

  async function searchAtcAirports(query) {
    const controller = new AbortController();
    atcAirportRequestController = controller;
    try {
      const response = await fetch(`/api/airport-search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || "Airport search is temporarily unavailable.");
      if (atcAirportRequestController !== controller) return;
      const airports = (data.airports || []).filter((airport) => /^[A-Z0-9]{4}$/.test(airport.icao || ""));
      const results = $("atc-airport-results");
      if (!airports.length) {
        results.replaceChildren(el("p", "atc-traffic-empty", "No ICAO-coded airports found."));
        results.classList.remove("hidden");
        setAtcLobbyStatus("No ICAO-coded airports match that search.");
        return;
      }
      results.replaceChildren(...airports.map((airport) => {
        const button = el("button", "", `${airport.icao} · ${airport.name}${airport.country ? ` · ${airport.country}` : ""}`);
        button.type = "button";
        button.setAttribute("role", "option");
        button.addEventListener("click", () => {
          atcSelectedAirport = {
            icao: airport.icao,
            name: airport.name,
            country: airport.country || "",
            lat: airport.lat,
            lon: airport.lon
          };
          $("atc-airport-search").value = `${airport.name} · ${airport.icao}`;
          $("atc-selected-airport").textContent = `${airport.icao} · ${airport.name}${airport.country ? ` · ${airport.country}` : ""}`;
          results.classList.add("hidden");
          setAtcLobbyStatus("Airport selected.");
        });
        return button;
      }));
      results.classList.remove("hidden");
      setAtcLobbyStatus("Select an airport from the results.");
    } catch (error) {
      if (error.name === "AbortError" || atcAirportRequestController !== controller) return;
      console.error("Could not search ATC airports.", error);
      $("atc-airport-results").classList.add("hidden");
      setAtcLobbyStatus(error.message || "Airport search is temporarily unavailable.", true);
    }
  }

  function formatAtcTime(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const seconds = totalSeconds % 60;
    return hours
      ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function updateAtcStopwatch() {
    if (!atcSession) return;
    const state = atcSession.state;
    const elapsed = state.phase === "playing" && state.alive && state.startedAt
      ? Math.max(state.survivalMs, Date.now() - state.startedAt)
      : state.survivalMs;
    $("atc-stopwatch").textContent = formatAtcTime(elapsed);
  }

  function atcCoordinates(airport, x, y) {
    const latitude = airport.lat + (500 - y) * atcWorldSpanMeters / atcWorldSize / 111_320;
    const longitudeScale = Math.max(0.08, Math.cos(airport.lat * Math.PI / 180));
    const longitude = airport.lon + (x - 500) * atcWorldSpanMeters / atcWorldSize / (111_320 * longitudeScale);
    return [longitude, latitude];
  }

  function atcPhaseLabel(aircraft) {
    const runway = aircraft.runwayIdent ? ` · RWY ${aircraft.runwayIdent}` : "";
    if (aircraft.phase === "holding") return `Holding · awaiting landing${runway}`;
    if (aircraft.phase === "landing") return `Approach · cleared to land${runway}`;
    if (aircraft.phase === "landing-roll") return `GROUND · landing roll${runway}`;
    if (aircraft.phase === "go-around") return `Go-around · climbing${runway}`;
    if (aircraft.phase === "waiting") return `GROUND · holding short${runway}`;
    if (aircraft.phase === "taxiing") return `GROUND · taxiing${runway}`;
    if (aircraft.phase === "takeoff-roll") return `GROUND · take-off roll${runway}`;
    if (aircraft.phase === "departure") return `Airborne · departing${runway}`;
    return aircraft.phase;
  }

  function isAtcGroundAircraft(aircraft) {
    return ["waiting", "taxiing", "takeoff-roll", "landing-roll"].includes(aircraft.phase);
  }

  function selectAtcAircraft(aircraftId) {
    if (!atcSession) return;
    atcSelectedAircraftId = aircraftId;
    renderAtcState(atcSession.state);
  }

  function renderAtcAirportMarker(airport) {
    if (!map || !atcSession || atcAirportMarker) return;
    const element = el("div", "atc-map-airport-marker");
    const symbol = el("span", "atc-map-airport-symbol");
    symbol.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M11 3h10v26H11zM16 6v4m0 4v4m0 4v4"/></svg>';
    element.append(symbol, el("span", "atc-map-airport-label", `${airport.icao} · ${airport.name}`));
    element.setAttribute("aria-hidden", "true");
    atcAirportMarker = new maplibregl.Marker({ element, anchor: "center" })
      .setLngLat(atcMapCenter(airport)).addTo(map);
  }

  function renderAtcMarkers(state) {
    if (!map || !atcSession) return;
    renderAtcAirportMarker(state.airport);
    const activeIds = new Set(state.traffic.map((aircraft) => aircraft.id));
    for (const [aircraftId, marker] of atcMarkers) {
      if (!activeIds.has(aircraftId)) {
        marker.remove();
        atcMarkers.delete(aircraftId);
      }
    }
    for (const aircraft of state.traffic) {
      let marker = atcMarkers.get(aircraft.id);
      if (!marker) {
        const element = el("div", "atc-aircraft-marker");
        const icon = el("span", "");
        icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${aircraftIconPath}"/></svg>`;
        element.append(icon, el("span", "atc-aircraft-callsign", aircraft.callsign));
        element.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          selectAtcAircraft(aircraft.id);
        });
        marker = new maplibregl.Marker({ element, anchor: "center", rotationAlignment: "map" })
          .setLngLat(atcCoordinates(state.airport, aircraft.x, aircraft.y))
          .setRotation(aircraft.heading || 0).addTo(map);
        atcMarkers.set(aircraft.id, marker);
      } else {
        marker.setLngLat(atcCoordinates(state.airport, aircraft.x, aircraft.y));
        marker.setRotation(aircraft.heading || 0);
      }
      const element = marker.getElement();
      const ground = isAtcGroundAircraft(aircraft);
      element.classList.toggle("selected", aircraft.id === atcSelectedAircraftId);
      element.classList.toggle("ground", ground);
      const label = element.querySelector(".atc-aircraft-callsign");
      const callsignLabel = ground ? `${aircraft.callsign} · GND` : aircraft.callsign;
      if (label.textContent !== callsignLabel) label.textContent = callsignLabel;
    }
  }

  function removeAtcMarkers() {
    for (const marker of atcMarkers.values()) marker.remove();
    atcMarkers.clear();
    atcAirportMarker?.remove();
    atcAirportMarker = undefined;
  }

  function renderAtcState(state) {
    if (!atcSession || state.revision < atcSession.state.revision) return;
    atcSession.state = state;
    const selected = state.traffic.find((aircraft) => aircraft.id === atcSelectedAircraftId);
    if (!selected) atcSelectedAircraftId = "";
    $("atc-mode-label").textContent = state.mode === "solo" ? "SINGLEPLAYER" : "MULTIPLAYER · PRIVATE ROOM";
    $("atc-session-title").textContent = state.airport.name;
    $("atc-airport-label").textContent = state.airport.icao;
    if (state.phase === "lobby") {
      setAtcSessionStatus("Waiting for another pilot to join. Share the private-room invite; the game starts when a second pilot joins.");
    } else if (state.phase === "countdown") {
      setAtcSessionStatus(`Room ready · starting in ${Math.max(1, Math.ceil((state.startAt - Date.now()) / 1000))} seconds.`);
    } else if (state.phase === "complete") {
      const winner = state.players.find((player) => player.id === state.winnerId);
      if (state.mode === "solo") {
        setAtcSessionStatus(state.collision
          ? `Collision between ${state.collision.aircraft.join(" and ")} · survived ${formatAtcTime(state.survivalMs)}.`
          : "Simulation complete.");
      } else {
        setAtcSessionStatus(winner
          ? `${winner.name} wins with the longest survival time · ${formatAtcTime(winner.survivalMs)}.`
          : "The room has ended.");
      }
    } else if (!state.alive) {
      setAtcSessionStatus(state.collision
        ? `Collision between ${state.collision.aircraft.join(" and ")} · survived ${formatAtcTime(state.survivalMs)}.`
        : "Your simulation has ended.");
    } else {
      setAtcSessionStatus(state.mode === "solo"
        ? "Clear arrivals and departures; conflicting aircraft will end your shift."
        : `${state.players.length} pilots · manage your own traffic; longest survival wins.`);
    }

    const scoreboardSignature = JSON.stringify([...state.players]
      .sort((first, second) => second.survivalMs - first.survivalMs)
      .map((player) => [player.id, player.name, player.airport.icao, player.alive, player.score,
        Math.floor(player.survivalMs / 1000), player.id === state.you]));
    if (scoreboardSignature !== atcScoreboardSignature) {
      atcScoreboardSignature = scoreboardSignature;
      $("atc-scoreboard").replaceChildren(...[...state.players]
        .sort((first, second) => second.survivalMs - first.survivalMs)
        .map((player) => {
          const row = el("div", `collision-score-row${player.id === state.you ? " you" : ""}`);
          row.setAttribute("role", "listitem");
          const identity = el("span", "collision-score-identity");
          identity.append(el("span", "", player.id === state.you ? `${player.name} · You` : player.name));
          identity.append(el("small", "", `${player.airport.icao} · ${player.alive ? "ACTIVE" : "FINISHED"}`));
          row.append(identity, el("strong", "collision-score-value", formatAtcTime(player.survivalMs)));
          return row;
        }));
    }

    const trafficSignature = JSON.stringify(state.traffic.map((aircraft) => [
      aircraft.id, aircraft.phase, aircraft.runwayIdent, Math.floor(aircraft.altitude / 500), aircraft.type === "arrival",
      aircraft.id === atcSelectedAircraftId
    ]));
    const trafficList = $("atc-traffic-list");
    if (trafficSignature !== trafficList.dataset.signature) {
      trafficList.dataset.signature = trafficSignature;
      trafficList.replaceChildren(...(state.traffic.length ? state.traffic.map((aircraft) => {
        const row = el("button", `atc-traffic-row${aircraft.id === atcSelectedAircraftId ? " selected" : ""}`);
        row.type = "button";
        row.setAttribute("aria-pressed", String(aircraft.id === atcSelectedAircraftId));
        const name = el("span", "");
        name.append(el("strong", "", aircraft.callsign), el("small", "", atcPhaseLabel(aircraft)));
        row.append(name, el("span", "", isAtcGroundAircraft(aircraft) ? "GND" : `${Math.round(aircraft.altitude)} ft`));
        row.addEventListener("click", () => selectAtcAircraft(aircraft.id));
        return row;
      }) : [el("p", "atc-traffic-empty", state.phase === "playing" ? "Waiting for simulated traffic…" : "Traffic will appear when the game starts.")]));
    }
    const canIssue = state.phase === "playing" && state.alive && Boolean(selected);
    $("atc-land").textContent = selected?.type === "arrival"
      ? `Clear to land RWY ${selected.runwayIdent}` : "Clear to land";
    $("atc-takeoff").textContent = selected?.type === "departure"
      ? `Clear for take-off RWY ${selected.runwayIdent}` : "Clear for take-off";
    $("atc-land").disabled = !canIssue || selected.type !== "arrival" || selected.phase !== "holding";
    $("atc-takeoff").disabled = !canIssue || selected.type !== "departure" || selected.phase !== "waiting";
    $("atc-go-around").disabled = !canIssue || selected.type !== "arrival" || selected.phase !== "landing";
    renderAtcMarkers(state);
    updateAtcStopwatch();
  }

  function beginAtcSession(result) {
    if (!map) throw new Error("The live map is still loading. Try again in a moment.");
    if (collisionSession) throw new Error("Exit the active aircraft collision game before starting ATC.");
    atcSession = {
      roomId: result.state.roomId,
      roomCode: result.state.roomCode,
      token: result.token,
      state: result.state
    };
    atcSelectedAircraftId = "";
    atcScoreboardSignature = "";
    $("atc-game-lobby").classList.add("hidden");
    $("atc-game-session").classList.remove("hidden");
    $("atc-room-invite").classList.toggle("hidden", result.state.mode !== "multiplayer");
    if (result.state.roomCode) {
      $("atc-room-code-display").textContent = result.state.roomCode;
      const invite = new URL(location.href);
      invite.search = "";
      invite.searchParams.set("atcRoom", result.state.roomCode);
      invite.hash = "atc-simulator";
      $("atc-invite-link").value = invite.toString();
    }
    mountAtcMap(result.state.airport);
    renderAtcState(result.state);
    clearInterval(atcStopwatchTimer);
    atcStopwatchTimer = setInterval(updateAtcStopwatch, 250);
    scheduleAtcPoll(0);
  }

  async function startAtcGame(endpoint) {
    const buttons = [$("atc-solo-start"), $("atc-room-create"), $("atc-room-join")];
    if (collisionSession) {
      setAtcLobbyStatus("Exit the active aircraft collision game before starting ATC.", true);
      return;
    }
    if (!map) {
      setAtcLobbyStatus("The live map is still loading. Try again in a moment.", true);
      return;
    }
    if (!atcSelectedAirport) {
      setAtcLobbyStatus("Search for and select an airport first.", true);
      $("atc-airport-search").focus();
      return;
    }
    buttons.forEach((button) => { button.disabled = true; });
    setAtcLobbyStatus("Connecting to the game server…");
    try {
      const result = await collisionApi(endpoint, {
        method: "POST",
        body: { name: $("atc-player-name").value.trim(), airport: atcSelectedAirport }
      });
      beginAtcSession(result);
    } catch (error) {
      console.error("Could not start the ATC simulator.", error);
      setAtcLobbyStatus(error.message || "The ATC game could not start. Please try again.", true);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  function scheduleAtcPoll(delay = 180) {
    clearTimeout(atcPollTimer);
    if (!atcSession) return;
    atcPollTimer = setTimeout(pollAtcRoom, delay);
  }

  async function pollAtcRoom() {
    if (!atcSession) return;
    const session = atcSession;
    try {
      const state = await collisionApi(`/api/games/atc/rooms/${encodeURIComponent(session.roomId)}`, {
        token: session.token
      });
      if (atcSession !== session) return;
      atcPollBackoff = 0;
      renderAtcState(state);
    } catch (error) {
      if (atcSession !== session) return;
      console.error("Could not refresh the ATC room state.", error);
      if (error.code === "room_not_found") {
        exitAtcGame(false, error.message);
        return;
      }
      setAtcSessionStatus("Connection interrupted · retrying the ATC server.");
      atcPollBackoff = Math.min(atcPollBackoff ? atcPollBackoff * 2 : 1000, 10_000);
    } finally {
      if (atcSession === session) scheduleAtcPoll(atcPollBackoff || 180);
    }
  }

  async function issueAtcClearance(clearance) {
    if (!atcSession) return;
    const aircraft = atcSession.state.traffic.find((entry) => entry.id === atcSelectedAircraftId);
    if (!aircraft) {
      $("atc-clearance-message").textContent = "Select an aircraft first.";
      return;
    }
    try {
      const state = await collisionApi(`/api/games/atc/rooms/${encodeURIComponent(atcSession.roomId)}/clearance`, {
        method: "POST",
        token: atcSession.token,
        body: { aircraftId: aircraft.id, clearance }
      });
      renderAtcState(state);
      const clearanceName = clearance === "go-around" ? "Go-around" : clearance === "takeoff" ? "Take-off" : "Landing";
      $("atc-clearance-message").textContent =
        `${clearanceName} clearance issued · ${aircraft.callsign} · RWY ${aircraft.runwayIdent}.`;
    } catch (error) {
      console.error("Could not issue the ATC clearance.", error);
      $("atc-clearance-message").textContent = error.message || "Clearance could not be issued.";
    }
  }

  function exitAtcGame(notifyServer = true, lobbyMessage = "You left the ATC room.") {
    if (!atcSession) return;
    const session = atcSession;
    atcSession = null;
    clearTimeout(atcPollTimer);
    clearInterval(atcStopwatchTimer);
    atcPollTimer = undefined;
    atcStopwatchTimer = undefined;
    if (notifyServer) {
      collisionApi(`/api/games/atc/rooms/${encodeURIComponent(session.roomId)}/leave`, {
        method: "POST", token: session.token, body: {}, keepalive: true
      }).catch((error) => console.error("Could not send the ATC room leave notification.", error));
    }
    $("atc-game-session").classList.add("hidden");
    $("atc-game-lobby").classList.remove("hidden");
    $("atc-room-code").value = "";
    $("atc-clearance-message").textContent = "Select an aircraft to issue a clearance.";
    setAtcLobbyStatus(lobbyMessage);
    restoreAtcMap();
    queueFlightGameFrame();
  }

  function endCollisionGame(message) {
    exitCollisionGame(false, message);
  }

  function collisionDirectionForKey(code) {
    return ({
      ArrowUp: "up", KeyW: "up",
      ArrowDown: "down", KeyS: "down",
      ArrowLeft: "left", KeyA: "left",
      ArrowRight: "right", KeyD: "right"
    })[code];
  }

  function shuffle(items) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [result[index], result[swap]] = [result[swap], result[index]];
    }
    return result;
  }
  function focusDuration(mode = focusMode) {
    return (mode === "work" ? Number(settings.focusWork) : Number(settings.focusBreak)) * 60;
  }
  function renderFocus() {
    $("focus-page").dataset.focusMode = focusMode;
    const seconds = Math.max(0, Math.ceil(focusRemaining));
    $("focus-clock").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    $("focus-session").textContent = `Session ${Math.min(settings.focusCompleted + 1, settings.focusSessions)} of ${settings.focusSessions} · ${focusMode === "work" ? "Focus" : "Break"}`;
    $("focus-start").textContent = focusRunning ? "Pause" : focusRemaining < focusDuration() ? "Resume" : focusMode === "work" ? "Start focus" : "Start break";
    $("focus-flight-enabled").checked = settings.focusFlight;
    $("focus-flight-from").value = settings.focusFlightFrom;
    $("focus-flight-to").value = settings.focusFlightTo;
    $("focus-flight-region").value = settings.focusFlightRegion;
    $("focus-flight-card").classList.toggle("hidden", !settings.focusFlight || !focusFlightRoute);
    document.querySelectorAll("[data-focus-mode]").forEach((button) => button.classList.toggle("active", button.dataset.focusMode === focusMode));
    settings.focusRemaining = focusRemaining;
    settings.focusMode = focusMode;
    saveSettings();
  }
  function setFocusMode(mode, reset = true) {
    focusMode = mode;
    if (reset) focusRemaining = focusDuration(mode);
    renderFocus();
  }
  async function toggleFocusTimer() {
    if (focusPreparing) return;
    if (focusRunning) {
      focusRemaining = Math.max(0, (focusDeadline - Date.now()) / 1000);
      if (focusMode === "work" && focusFlightRoute && focusFlightStartedAt) {
        focusFlightElapsedMs += Date.now() - focusFlightStartedAt;
        focusFlightStartedAt = 0;
      }
      clearInterval(focusInterval);
      focusRunning = false;
      renderFocus();
      return;
    }
    const startingFreshWork = focusMode === "work" && focusRemaining >= focusDuration();
    if (focusMode === "work" && settings.focusFlight && (!focusFlightRoute || startingFreshWork)) {
      focusPreparing = true;
      $("focus-start").disabled = true;
      try {
        focusFlightRoute = await chooseFocusRoute();
        focusFlightStartedAt = Date.now();
        focusFlightElapsedMs = 0;
        focusFlightDurationMs = focusRemaining * 1000;
        renderFocusFlight(0);
      } catch (error) {
        console.error("Could not prepare a focus flight.", error);
        showMessage(error.message || "A route could not be prepared for this focus session.");
        focusFlightRoute = null;
        focusFlightStartedAt = 0;
      } finally {
        focusPreparing = false;
        $("focus-start").disabled = false;
      }
    }
    focusRunning = true;
    if (focusMode === "work" && focusFlightRoute) focusFlightStartedAt = Date.now();
    focusDeadline = Date.now() + focusRemaining * 1000;
    renderFocus();
    clearInterval(focusInterval);
    focusInterval = setInterval(() => {
      focusRemaining = Math.max(0, (focusDeadline - Date.now()) / 1000);
      const left = Math.ceil(focusRemaining);
      $("focus-clock").textContent = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
      if (focusMode === "work" && focusFlightRoute) {
        const elapsed = focusFlightElapsedMs + (focusFlightStartedAt ? Date.now() - focusFlightStartedAt : 0);
        renderFocusFlight(focusFlightDurationMs > 0 ? Math.min(1, elapsed / focusFlightDurationMs) : 1);
      }
      if (Date.now() - lastFocusSave > 5000) {
        lastFocusSave = Date.now();
        settings.focusRemaining = focusRemaining;
        saveSettings();
      }
      if (focusRemaining <= 0) completeFocusPhase();
    }, 250);
  }
  function completeFocusPhase() {
    clearInterval(focusInterval);
    focusRunning = false;
    if (focusMode === "work") {
      focusFlightElapsedMs = focusFlightDurationMs;
      focusFlightStartedAt = 0;
      if (focusFlightRoute) renderFocusFlight(1);
      settings.focusCompleted = (settings.focusCompleted + 1) % Math.max(1, settings.focusSessions);
      setFocusMode("break");
      showMessage(settings.focusCompleted ? "Focus session complete. Take a short break." : "All focus sessions complete. Take a well-earned rest.");
    } else {
      setFocusMode("work");
      showMessage("Break complete. Ready for another focus session?");
    }
  }
  function saveFocusSettings() {
    settings.focusWork = Math.max(1, Math.min(180, Number($("focus-work-duration").value) || 25));
    settings.focusBreak = Math.max(1, Math.min(60, Number($("focus-break-duration").value) || 5));
    settings.focusSessions = Math.max(1, Math.min(12, Number($("focus-session-count").value) || 4));
    if (!focusRunning) focusRemaining = focusDuration();
    $("focus-work-duration").value = settings.focusWork;
    $("focus-break-duration").value = settings.focusBreak;
    $("focus-session-count").value = settings.focusSessions;
    focusFlightRoute = null;
    focusFlightElapsedMs = 0;
    focusFlightStartedAt = 0;
    renderFocus();
  }
  async function findFocusAirport(query) {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return null;
    const local = airportQuestionPool.find((airport) =>
      [airport.icao, airport.iata, airport.name, airport.municipality].some((value) => String(value || "").toLowerCase() === trimmed));
    if (local) return local;
    const response = await fetch(`/api/airport-search?${new URLSearchParams({ q: query.trim() })}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || "Airport search is temporarily unavailable.");
    return result.airports?.[0] || null;
  }
  async function chooseFocusRoute() {
    const [requestedFrom, requestedTo] = await Promise.all([
      findFocusAirport(settings.focusFlightFrom),
      findFocusAirport(settings.focusFlightTo)
    ]);
    const region = settings.focusFlightRegion.trim().toLowerCase();
    let candidates = airportQuestionPool.filter((airport) => airport.icao && Number.isFinite(airport.lat) &&
      Number.isFinite(airport.lon) && (!region || String(airport.country || "").toLowerCase().includes(region)));
    if (!candidates.length && !(requestedFrom && requestedTo)) {
      throw new Error("No airports match that country or region in the airport directory.");
    }
    if (settings.focusFlightFrom && !requestedFrom) throw new Error(`No departure airport matched “${settings.focusFlightFrom}”.`);
    if (settings.focusFlightTo && !requestedTo) throw new Error(`No destination airport matched “${settings.focusFlightTo}”.`);
    if (requestedFrom && region && !String(requestedFrom.country || "").toLowerCase().includes(region)) {
      throw new Error("The departure airport is outside the selected region.");
    }
    if (requestedTo && region && !String(requestedTo.country || "").toLowerCase().includes(region)) {
      throw new Error("The destination airport is outside the selected region.");
    }
    const origin = requestedFrom || [...candidates].sort((a, b) =>
      distanceBetween(settings.location, a) - distanceBetween(settings.location, b))[0];
    if (!origin) throw new Error("Choose a valid departure airport or location.");
    if (requestedTo && requestedTo.icao === origin.icao) throw new Error("Choose a destination different from the departure airport.");
    const expectedKm = Math.max(80, (Number(settings.focusWork) / 60) * 700);
    const possibleDestinations = candidates.filter((airport) => airport.icao !== origin.icao &&
      distanceBetween(origin, airport) >= expectedKm * 0.45 &&
      distanceBetween(origin, airport) <= expectedKm * 1.65);
    const destination = requestedTo || (possibleDestinations.length
      ? possibleDestinations[Math.floor(Math.random() * possibleDestinations.length)]
      : candidates.find((airport) => airport.icao !== origin.icao));
    if (!destination) throw new Error("A second airport is needed to create a route.");
    const model = aircraftLibrary[Math.floor(Math.random() * aircraftLibrary.length)];
    return { origin, destination, model, routeKm: distanceBetween(origin, destination), callSign: `AAM${Math.floor(100 + Math.random() * 900)}` };
  }
  function renderFocusFlight(progress) {
    if (!focusFlightRoute) return;
    const card = $("focus-flight-card");
    const { origin, destination, model, routeKm, callSign } = focusFlightRoute;
    const from = origin.iata || origin.icao;
    const to = destination.iata || destination.icao;
    if (card.dataset.routeId !== callSign) {
      const svgNamespace = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNamespace, "svg");
      svg.setAttribute("class", "focus-flight-map");
      svg.setAttribute("viewBox", "0 0 1000 180");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", `Simulated route from ${origin.name} to ${destination.name}`);
      const routePath = document.createElementNS(svgNamespace, "path");
      routePath.setAttribute("class", "focus-flight-route");
      routePath.setAttribute("d", "M 90 82 C 280 0, 720 164, 910 82");
      const progressPath = document.createElementNS(svgNamespace, "path");
      progressPath.setAttribute("class", "focus-flight-route-progress");
      progressPath.setAttribute("pathLength", "100");
      progressPath.setAttribute("stroke-dasharray", "100");
      progressPath.setAttribute("d", routePath.getAttribute("d"));
      const originDot = document.createElementNS(svgNamespace, "circle");
      originDot.setAttribute("class", "focus-flight-airport-dot");
      originDot.setAttribute("cx", "90");
      originDot.setAttribute("cy", "82");
      originDot.setAttribute("r", "7");
      const destinationDot = document.createElementNS(svgNamespace, "circle");
      destinationDot.setAttribute("class", "focus-flight-airport-dot");
      destinationDot.setAttribute("cx", "910");
      destinationDot.setAttribute("cy", "82");
      destinationDot.setAttribute("r", "7");
      const plane = document.createElementNS(svgNamespace, "g");
      plane.setAttribute("class", "focus-flight-plane");
      const aircraftShape = document.createElementNS(svgNamespace, "path");
      aircraftShape.setAttribute("d", "M21.5 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13.5 19v-5.5z");
      aircraftShape.setAttribute("transform", "translate(-12 -12)");
      plane.append(aircraftShape);
      const originLabel = document.createElementNS(svgNamespace, "text");
      originLabel.setAttribute("class", "focus-flight-map-label");
      originLabel.setAttribute("x", "90");
      originLabel.setAttribute("y", "145");
      originLabel.textContent = from;
      const destinationLabel = document.createElementNS(svgNamespace, "text");
      destinationLabel.setAttribute("class", "focus-flight-map-label");
      destinationLabel.setAttribute("x", "910");
      destinationLabel.setAttribute("y", "145");
      destinationLabel.setAttribute("text-anchor", "end");
      destinationLabel.textContent = to;
      svg.append(routePath, progressPath, originDot, destinationDot, plane, originLabel, destinationLabel);
      card.replaceChildren(
        el("span", "eyebrow focus-flight-status"),
        el("strong", "focus-flight-callsign", `${callSign} · ${model.model}`),
        el("div", "focus-flight-airports", `${from}  ${origin.name}  →  ${to}  ${destination.name}`),
        svg,
        el("small", "", `${Math.round(routeKm).toLocaleString()} km · Flight Mode is a visual focus companion, not live flight tracking.`)
      );
      card.dataset.routeId = callSign;
      card.classList.remove("hidden", "route-visible");
      requestAnimationFrame(() => card.classList.add("route-visible"));
    }
    const fraction = Math.max(0, Math.min(1, progress));
    const path = card.querySelector(".focus-flight-route-progress");
    const plane = card.querySelector(".focus-flight-plane");
    const status = card.querySelector(".focus-flight-status");
    path.setAttribute("stroke-dashoffset", String((1 - fraction) * 100));
    status.textContent = fraction >= 1 ? "ARRIVED · SIMULATED FLIGHT" : "IN FLIGHT · SIMULATED ROUTE";
    const totalLength = path.getTotalLength();
    const position = path.getPointAtLength(totalLength * fraction);
    const previousPosition = path.getPointAtLength(Math.max(0, totalLength * fraction - 1));
    const nextPosition = path.getPointAtLength(Math.min(totalLength, totalLength * fraction + 1));
    const angle = Math.atan2(nextPosition.y - previousPosition.y, nextPosition.x - previousPosition.x) * 180 / Math.PI + 90;
    plane.setAttribute("transform", `translate(${position.x} ${position.y}) rotate(${angle})`);
    card.classList.remove("hidden");
  }
  function renderAircraftLibrary() {
    const query = $("aircraft-library-search").value.trim().toLowerCase();
    const models = aircraftLibrary.filter((item) => query.split(/\s+/).filter(Boolean).every((term) =>
      Object.values(item).some((value) => String(value).toLowerCase().includes(term))
    ));
    $("aircraft-library-count").textContent = `${models.length} of ${aircraftLibrary.length} aircraft`;
    $("aircraft-library-grid").replaceChildren(...models.map((model) => {
      const card = el("article", "aircraft-library-card info-card");
      const heading = el("div", "library-card-heading");
      heading.append(el("span", "library-type", model.type), el("span", "library-manufacturer", model.manufacturer));
      card.append(heading, el("h3", "", model.model));
      const specs = [
        ["Engines", model.engines], ["Power / thrust", model.power], ["Range", model.range],
        ["Cruise", model.cruise], ["MTOW", model.mtow], ["Operating empty", model.empty],
        ["Typical seats", model.seats], ["Dimensions", model.dimensions], ["First flight", model.first],
        ["Operators", model.operators]
      ];
      const grid = el("div", "library-specs");
      for (const [label, value] of specs) {
        const field = el("div", "library-spec");
        field.append(el("span", "", label), el("strong", "", value));
        grid.append(field);
      }
      card.append(grid);
      return card;
    }));
    if (!models.length) $("aircraft-library-grid").append(el("div", "empty-row", "No aircraft match that search."));
  }
  function openFlightLogForm(entry = null) {
    flightLogEditId = entry?.id || "";
    $("flight-log-form").classList.remove("hidden");
    const fields = { airline: "log-airline", number: "log-number", origin: "log-origin", destination: "log-destination", date: "log-date", aircraft: "log-aircraft", registration: "log-registration", seat: "log-seat", notes: "log-notes" };
    for (const [key, id] of Object.entries(fields)) $(id).value = entry?.[key] || (key === "date" ? new Date().toISOString().slice(0, 10) : "");
    $("flight-log-save").textContent = entry ? "Update flight" : "Save flight";
    $("log-airline").focus();
  }
  function closeFlightLogForm() {
    $("flight-log-form").classList.add("hidden");
    flightLogEditId = "";
  }
  function saveFlightLog() {
    const entry = {
      id: flightLogEditId || (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`),
      airline: $("log-airline").value.trim(), number: $("log-number").value.trim(),
      origin: $("log-origin").value.trim(), destination: $("log-destination").value.trim(),
      date: $("log-date").value, aircraft: $("log-aircraft").value.trim(),
      registration: $("log-registration").value.trim(), seat: $("log-seat").value.trim(),
      notes: $("log-notes").value.trim(), updatedAt: Date.now()
    };
    if (!entry.airline && !entry.number && !entry.origin && !entry.destination) {
      showMessage("Add an airline, flight number or route before saving.");
      return;
    }
    const index = flightLogs.findIndex((item) => item.id === entry.id);
    if (index >= 0) flightLogs.splice(index, 1, entry);
    else flightLogs.push(entry);
    writeLocalList("aeroam-flight-log-v1", flightLogs);
    closeFlightLogForm();
    renderFlightLog();
  }
  function logWithinPeriod(entry) {
    if (logPeriod === "lifetime") return true;
    if (!entry.date) return false;
    const elapsed = Date.now() - new Date(`${entry.date}T00:00:00`).getTime();
    const day = 86_400_000;
    if (logPeriod === "day") return elapsed >= 0 && elapsed < day;
    if (logPeriod === "week") return elapsed >= 0 && elapsed < day * 7;
    if (logPeriod === "month") return elapsed >= 0 && elapsed < day * 30.5;
    if (logPeriod === "year") return elapsed >= 0 && elapsed < day * 365.25;
    return elapsed >= 0 && elapsed < day * 365.25 * 5;
  }
  function renderFlightLog() {
    const list = $("flight-log-list");
    const entries = flightLogs.filter(logWithinPeriod).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    $("log-periods").querySelectorAll("button").forEach((button) => button.classList.toggle("active", button.dataset.period === logPeriod));
    if (!entries.length) {
      list.replaceChildren(el("div", "empty-row", "No flights recorded in this period yet."));
      return;
    }
    list.replaceChildren(...entries.map((entry) => {
      const card = el("article", "flight-log-entry info-card");
      const heading = el("div", "flight-log-entry-heading");
      heading.append(el("span", "eyebrow", entry.date ? new Date(`${entry.date}T12:00:00`).toLocaleDateString([], { dateStyle: "long" }) : "Date not recorded"));
      const controls = el("div", "flight-log-entry-controls");
      const edit = el("button", "text-button", "Edit");
      edit.type = "button";
      edit.addEventListener("click", () => openFlightLogForm(entry));
      const remove = el("button", "text-button", "Delete");
      remove.type = "button";
      remove.addEventListener("click", () => {
        const index = flightLogs.findIndex((item) => item.id === entry.id);
        if (index >= 0) flightLogs.splice(index, 1);
        writeLocalList("aeroam-flight-log-v1", flightLogs);
        renderFlightLog();
      });
      controls.append(edit, remove);
      heading.append(controls);
      card.append(heading, el("h3", "", [entry.airline, entry.number].filter(Boolean).join(" ") || "Flight"));
      const route = [entry.origin, entry.destination].filter(Boolean).join(" → ");
      if (route) card.append(el("p", "log-route", route));
      const details = [entry.aircraft, entry.registration && `Reg ${entry.registration}`, entry.seat && `Seat ${entry.seat}`].filter(Boolean).join(" · ");
      if (details) card.append(el("p", "log-details", details));
      if (entry.notes) card.append(el("p", "log-notes-copy", entry.notes));
      return card;
    }));
  }
  function updateReplayChoices() {
    const select = $("replay-aircraft");
    if (!select) return;
    const prior = select.value;
    const entries = Object.entries(aircraftTrail).filter(([, points]) => points.length > 1)
      .sort((a, b) => b[1].at(-1).time - a[1].at(-1).time);
    select.replaceChildren(new Option(entries.length ? "Choose tracked aircraft…" : "No local track history yet", ""));
    entries.forEach(([icao, points]) => {
      const live = aircraft.find((flight) => flight.icao === icao);
      const recent = recentlyTracked.find((flight) => flight.icao === icao);
      select.append(new Option(`${live?.callsign || recent?.callsign || icao} · ${points.length} positions`, icao));
    });
    if (entries.some(([icao]) => icao === prior)) select.value = prior;
    renderReplayPoint();
  }
  function replayPoint() {
    const points = aircraftTrail[$("replay-aircraft").value] || [];
    if (!points.length) return null;
    return points[Math.round((Number($("replay-time").value) / 100) * (points.length - 1))];
  }
  function renderReplayPoint() {
    const seekPercent = Number($("replay-time").value);
    $("replay-time").style.setProperty("--seek-progress", `${seekPercent}%`);
    const point = replayPoint();
    if (!point) {
      $("replay-output").textContent = "Track replay is collected locally while AeroAM is open. Recent history is kept for up to 12 hours.";
      return;
    }
    $("replay-output").textContent = `${new Date(point.time).toLocaleString()} · ${point.lat.toFixed(4)}°, ${point.lon.toFixed(4)}°${Number.isFinite(point.altitude) ? ` · ${Math.round(point.altitude * 3.28084).toLocaleString()} ft` : ""}`;
    if (replayMarker && replayActiveIcao === $("replay-aircraft").value && !replayOverlayHidden) {
      replayMarker.setLngLat([point.lon, point.lat]);
      setReplayRoute(aircraftTrail[replayActiveIcao] || []);
    }
  }
  function showReplayOnMap() {
    const icao = $("replay-aircraft").value;
    const points = aircraftTrail[icao] || [];
    const point = replayPoint();
    if (!point || !map) return;
    setPage("map-page");
    map.flyTo({ center: [point.lon, point.lat], zoom: Math.max(map.getZoom(), 7), duration: 1000 });
    if (!replayMarker) {
      const element = el("div", "replay-aircraft-marker");
      element.append(el("span", "replay-plane", "✈"), el("span", "replay-label"));
      replayMarker = new maplibregl.Marker({ element, anchor: "center" }).setLngLat([point.lon, point.lat]).addTo(map);
    }
    replayActiveIcao = icao;
    replayOverlayHidden = false;
    replayMarker.getElement().classList.remove("replay-overlay-hidden");
    replayMarker.setLngLat([point.lon, point.lat]);
    replayMarker.getElement().querySelector(".replay-label").textContent =
      aircraft.find((flight) => flight.icao === icao)?.callsign || recentlyTracked.find((flight) => flight.icao === icao)?.callsign || icao;
    setReplayRoute(points);
    $("replay-output").textContent = `${replayMarker.getElement().querySelector(".replay-label").textContent} · ${points.length} locally recorded positions · ${new Date(point.time).toLocaleString()}`;
  }
  let arPosition = null;
  async function startAR() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access requires HTTPS and a supported browser.");
      if (window.DeviceOrientationEvent?.requestPermission) {
        const permission = await window.DeviceOrientationEvent.requestPermission();
        if (permission !== "granted") throw new Error("Motion sensor permission was not granted.");
      }
      arStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      $("ar-camera").srcObject = arStream;
      $("ar-start").classList.add("hidden");
      $("ar-stop").classList.remove("hidden");
      $("ar-status").classList.add("hidden");
      if (!arOrientationListening) {
        window.addEventListener("deviceorientation", updateARHeading, true);
        arOrientationListening = true;
      }
      navigator.geolocation.getCurrentPosition((position) => {
        arPosition = { lat: position.coords.latitude, lon: position.coords.longitude, altitude: position.coords.altitude || 0 };
        renderARAircraft();
      }, (error) => {
        console.error("AR location lookup failed.", error);
        $("ar-status").textContent = "Allow location access to place live aircraft in the sky view.";
        $("ar-status").classList.remove("hidden");
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
    } catch (error) {
      console.error("AR mode could not start.", error);
      $("ar-status").textContent = error.message || "Camera or motion-sensor access is unavailable.";
      $("ar-status").classList.remove("hidden");
      showMessage(error.message || "AR mode could not start.");
    }
  }
  function updateARHeading(event) {
    const headingValue = Number.isFinite(event.webkitCompassHeading) ? event.webkitCompassHeading
      : Number.isFinite(event.alpha) ? (360 - event.alpha + (screen.orientation?.angle || 0)) % 360 : arHeading;
    arHeading = headingValue;
    renderARAircraft();
  }
  function bearingTo(from, to) {
    const radians = (value) => value * Math.PI / 180;
    const y = Math.sin(radians(to.lon - from.lon)) * Math.cos(radians(to.lat));
    const x = Math.cos(radians(from.lat)) * Math.sin(radians(to.lat)) - Math.sin(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.cos(radians(to.lon - from.lon));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function renderARAircraft() {
    if (!arPosition) return;
    const visible = aircraft.map((flight) => {
      const distance = distanceBetween(arPosition, flight);
      const relative = ((bearingTo(arPosition, flight) - arHeading + 540) % 360) - 180;
      return { flight, distance, relative };
    }).filter((entry) => entry.distance < 180 && Math.abs(entry.relative) < 46)
      .sort((a, b) => a.distance - b.distance).slice(0, 16);
    const target = $("ar-aircraft");
    target.replaceChildren(...visible.map(({ flight, distance, relative }) => {
      const label = el("button", "ar-label");
      label.type = "button";
      label.style.left = `${50 + relative / 46 * 45}%`;
      const altitudeAngle = Math.atan2(Math.max(0, (flight.baroAltitude || 0) - arPosition.altitude), distance * 1000) * 180 / Math.PI;
      label.style.top = `${Math.max(14, Math.min(76, 57 - altitudeAngle * 1.15))}%`;
      label.append(el("strong", "", flight.callsign || flight.icao), el("span", "", `${Math.round(distance)} km · ${altitude(flight)}`));
      label.addEventListener("click", () => openAircraft(flight.icao));
      return label;
    }));
    if (!visible.length && arStream) {
      $("ar-status").textContent = "No aircraft from the current live map feed are in this direction.";
      $("ar-status").classList.remove("hidden");
    } else $("ar-status").classList.add("hidden");
  }
  function stopAR() {
    if (arStream) arStream.getTracks().forEach((track) => track.stop());
    arStream = undefined;
    $("ar-camera").srcObject = null;
    $("ar-start").classList.remove("hidden");
    $("ar-stop").classList.add("hidden");
    $("ar-status").textContent = "Enable your camera to start the sky view.";
    $("ar-status").classList.remove("hidden");
    $("ar-aircraft").replaceChildren();
  }
  function formatMediaTime(seconds) {
    if (!Number.isFinite(seconds)) return "LIVE";
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  }
  function updateRadioControls() {
    const player = $("radio-player");
    const seek = $("radio-seek");
    const duration = player.duration;
    $("radio-time").textContent = player.paused ? "0:00" : formatMediaTime(player.currentTime);
    if (Number.isFinite(duration) && duration > 0) {
      seek.disabled = false;
      seek.value = String(Math.round(player.currentTime / duration * 1000));
      seek.style.setProperty("--seek-progress", `${Number(seek.value) / 10}%`);
    } else {
      seek.disabled = true;
      seek.value = "0";
      seek.style.setProperty("--seek-progress", "0%");
    }
    $("radio-play-toggle").textContent = player.paused ? "▶" : "Ⅱ";
    $("radio-play-toggle").setAttribute("aria-label", player.paused ? "Play radio" : "Pause radio");
  }
  async function searchAirportTime(query) {
    const target = $("airport-time-results");
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      target.replaceChildren(el("div", "empty-row", "Enter an airport code, name or city."));
      return;
    }
    target.replaceChildren(el("div", "empty-row", "Searching the airport directory…"));
    try {
      const response = await fetch(`/api/airport-search?${new URLSearchParams({ q: trimmed })}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Airport search returned HTTP ${response.status}`);
      target.replaceChildren(...(result.airports || []).map((airport) => {
        const row = el("button", "airport-time-result");
        row.type = "button";
        const caption = el("span", "", [airport.icao, airport.iata, airport.municipality, airport.country].filter(Boolean).join(" · "));
        row.append(el("strong", "", airport.name), caption, el("time", "", "Loading local time…"));
        row.addEventListener("click", async () => {
          try {
            const params = new URLSearchParams({ latitude: String(airport.lat), longitude: String(airport.lon), current: "temperature_2m", timezone: "auto" });
            const timeResponse = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
            if (!timeResponse.ok) throw new Error(`Timezone lookup returned HTTP ${timeResponse.status}`);
            const timeData = await timeResponse.json();
            row.querySelector("time").textContent = `${new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", timeZone: timeData.timezone }).format(new Date())} · ${timeData.timezone}`;
          } catch (error) {
            console.error("Airport time lookup failed.", error);
            row.querySelector("time").textContent = "Local time unavailable";
          }
          if (map) {
            setPage("map-page");
            map.flyTo({ center: [airport.lon, airport.lat], zoom: Math.max(map.getZoom(), 9), duration: 1100 });
          }
        });
        return row;
      }));
      if (!result.airports?.length) target.append(el("div", "empty-row", "No airports found."));
    } catch (error) {
      console.error("Airport time search failed.", error);
      target.replaceChildren(el("div", "empty-row", error.message || "Airport search is temporarily unavailable."));
    }
  }
  const aircraftPerPassengerKm = { A320: 0.090, B738: 0.095, B789: 0.072, AT76: 0.120, B77W: 0.090 };
  const aircraftPassengerCounts = { A320: 150, B738: 160, B789: 260, AT76: 60, B77W: 350 };
  const carPerKm = { corolla: 0.105, model3: 0.060, rav4: 0.180, f150: 0.290 };
  function compareCarbon() {
    const distance = Number($("carbon-distance").value);
    if (!Number.isFinite(distance) || distance <= 0 || distance > 20000) {
      $("carbon-result").textContent = "Enter a route distance between 1 and 20,000 km.";
      return;
    }
    const planeType = $("carbon-aircraft-model").value;
    const carType = $("carbon-car-model").value;
    const planePerPassengerKg = distance * aircraftPerPassengerKm[planeType];
    const planeFlightKg = planePerPassengerKg * aircraftPassengerCounts[planeType];
    const carTripKg = distance * carPerKm[carType];
    const carPerPersonKg = carTripKg / 1.5;
    const carLabel = $("carbon-car-model").selectedOptions[0].textContent;
    $("carbon-result").replaceChildren(
      el("strong", "", `${planePerPassengerKg.toFixed(1)} kg CO₂ per plane passenger · ${carPerPersonKg.toFixed(1)} kg per car occupant`),
      el("span", "", `Approx. flight total: ${Math.round(planeFlightKg).toLocaleString()} kg for ${aircraftPassengerCounts[planeType]} passengers; ${carTripKg.toFixed(1)} kg for one ${carLabel} carrying 1.5 occupants.`),
      el("small", "", "Indicative model-based averages; actual emissions vary by aircraft, occupancy, route, driving and electricity mix.")
    );
  }
  function decodePolyline(encoded) {
    const points = [];
    let index = 0, lat = 0, lon = 0;
    while (index < encoded.length) {
      let result = 0, shift = 0, byte;
      do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20 && index < encoded.length);
      lat += result & 1 ? ~(result >> 1) : result >> 1;
      result = 0; shift = 0;
      do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20 && index < encoded.length);
      lon += result & 1 ? ~(result >> 1) : result >> 1;
      points.push({ lat: lat / 1e5, lon: lon / 1e5 });
    }
    return points;
  }
  function parseCsvRow(line) {
    const cells = [];
    let value = "", quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === "\"" && quoted && line[index + 1] === "\"") { value += "\""; index += 1; }
      else if (character === "\"") quoted = !quoted;
      else if (character === "," && !quoted) { cells.push(value); value = ""; }
      else value += character;
    }
    cells.push(value);
    return cells;
  }
  function parseStravaCsv(text) {
    const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
    if (rows.length < 2) throw new Error("The activity CSV contains no activity rows.");
    const headers = parseCsvRow(rows[0]).map((header) => header.trim().toLowerCase());
    const distanceIndex = headers.findIndex((header) => /^distance(?:\s*\(|_|$)/.test(header));
    if (distanceIndex < 0) throw new Error("No distance column was found in the activity CSV.");
    const nameIndex = headers.findIndex((header) => /^(activity name|name)$/.test(header));
    const dateIndex = headers.findIndex((header) => /^(activity date|date)$/.test(header));
    const units = headers[distanceIndex];
    const values = rows.slice(1).map(parseCsvRow).map((row, index) => {
      const raw = Number(String(row[distanceIndex] || "").trim());
      if (!Number.isFinite(raw) || raw <= 0) return null;
      const meters = /mile|\bmi\b/.test(units) ? raw * 1609.344
        : /kilometer|\bkm\b/.test(units) ? raw * 1000
          : raw > 1000 ? raw : raw * 1000;
      return {
        name: row[nameIndex] || `Activity ${index + 1}`,
        date: row[dateIndex] || "",
        distanceMeters: meters,
        points: []
      };
    }).filter(Boolean);
    if (!values.length) throw new Error("The activity CSV contains no valid distances.");
    return values;
  }
  async function unzipTextEntries(file) {
    if (file.size > 100 * 1024 * 1024) throw new Error("ZIP exports larger than 100 MB are not supported.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let endOffset = -1;
    for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
      if (view.getUint32(offset, true) === 0x06054b50 &&
          offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
        endOffset = offset;
        break;
      }
    }
    if (endOffset < 0) throw new Error("This file is not a valid ZIP archive.");
    const entryCount = view.getUint16(endOffset + 10, true);
    let directoryOffset = view.getUint32(endOffset + 16, true);
    let totalUncompressedBytes = 0;
    const entries = [];
    for (let index = 0; index < entryCount; index += 1) {
      if (view.getUint32(directoryOffset, true) !== 0x02014b50) throw new Error("The ZIP archive directory is damaged.");
      const method = view.getUint16(directoryOffset + 10, true);
      const compressedSize = view.getUint32(directoryOffset + 20, true);
      const uncompressedSize = view.getUint32(directoryOffset + 24, true);
      const nameLength = view.getUint16(directoryOffset + 28, true);
      const extraLength = view.getUint16(directoryOffset + 30, true);
      const commentLength = view.getUint16(directoryOffset + 32, true);
      const localOffset = view.getUint32(directoryOffset + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(directoryOffset + 46, directoryOffset + 46 + nameLength));
      directoryOffset += 46 + nameLength + extraLength + commentLength;
      if (!/\.(?:csv|gpx|tcx)$/i.test(name) || name.endsWith("/")) continue;
      totalUncompressedBytes += uncompressedSize;
      if (totalUncompressedBytes > 150 * 1024 * 1024) throw new Error("The uncompressed Strava ZIP content exceeds 150 MB.");
      if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`The ZIP entry ${name} is damaged.`);
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataOffset, dataOffset + compressedSize);
      let content;
      if (method === 0) content = compressed;
      else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        content = new Uint8Array(await new Response(stream).arrayBuffer());
      } else throw new Error(`The ZIP compression used by ${name} is not supported in this browser.`);
      entries.push({ name, text: new TextDecoder().decode(content) });
    }
    return entries;
  }
  function parseTrackFile(text, extension) {
    const xml = new DOMParser().parseFromString(text, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error(`The activity file is not valid ${extension.toUpperCase()} XML.`);
    const pointNodes = [...xml.querySelectorAll(extension === "gpx" ? "trkpt" : "Trackpoint")];
    const points = pointNodes.map((node) => ({ lat: Number(node.getAttribute("lat") || node.querySelector("Position LatitudeDegrees")?.textContent), lon: Number(node.getAttribute("lon") || node.querySelector("Position LongitudeDegrees")?.textContent) })).filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
    if (points.length < 2) throw new Error("This activity contains fewer than two GPS points.");
    const distanceMeters = points.slice(1).reduce((total, point, index) => total + distanceBetween(points[index], point) * 1000, 0);
    return [{ name: "GPS activity", date: "", distanceMeters, points }];
  }
  function matchStravaRoute(distanceMeters, points, activityLabel = "activity") {
    const results = $("strava-results");
    if (!Number.isFinite(distanceMeters) || distanceMeters < 500) {
      results.replaceChildren(el("div", "empty-row", "This activity does not include a usable GPS route or distance."));
      return;
    }
    const activityKm = distanceMeters / 1000;
    const allAirports = airportQuestionPool.filter((airport) =>
      (airport.difficulty === "major" || airport.difficulty === "common") &&
      airport.icao && airport.iata && Number.isFinite(airport.lat) && Number.isFinite(airport.lon));
    const stride = Math.max(1, Math.ceil(allAirports.length / 500));
    const sampled = allAirports.filter((_airport, index) => index % stride === 0);
    const nearby = points.length
      ? [...allAirports].sort((a, b) => Math.min(distanceBetween(a, points[0]), distanceBetween(a, points.at(-1))) -
        Math.min(distanceBetween(b, points[0]), distanceBetween(b, points.at(-1)))).slice(0, 100)
      : [];
    const airports = [...new Map([...quizAirports, ...sampled, ...nearby].map((airport) => [airport.icao, airport])).values()];
    const matches = [];
    for (let from = 0; from < airports.length; from += 1) {
      for (let to = from + 1; to < airports.length; to += 1) {
        const routeKm = distanceBetween(airports[from], airports[to]);
        const errorPercent = Math.abs(routeKm - activityKm) / activityKm * 100;
        if (errorPercent <= (activityKm < 150 ? 20 : 12)) matches.push({ from: airports[from], to: airports[to], routeKm, errorPercent });
      }
    }
    matches.sort((a, b) => a.errorPercent - b.errorPercent);
    results.replaceChildren(el("strong", "", `${activityKm.toFixed(1)} km ${activityLabel}`));
    if (!matches.length) {
      results.append(el("span", "", "No close airport-pair distance found in the route sample. This is a distance comparison, not a flight booking or a claim that the activity followed this route."));
      return;
    }
    for (const match of matches.slice(0, 5)) {
      const result = el("div", "strava-match");
      result.append(el("strong", "", `${match.from.iata} → ${match.to.iata}`), el("span", "", `${match.from.name} to ${match.to.name} · ${Math.round(match.routeKm).toLocaleString()} km · ${match.errorPercent.toFixed(1)}% distance difference`));
      results.append(result);
    }
    if (points.length) results.append(el("small", "", `Matched against the activity's ${points.length} recorded GPS points and airport reference coordinates.`));
  }
  function showStravaActivity(index) {
    const activity = stravaActivities[index];
    if (!activity) return;
    const combined = $("strava-total-distance").checked;
    const distanceMeters = combined
      ? stravaActivities.reduce((total, entry) => total + entry.distanceMeters, 0)
      : activity.distanceMeters;
    const points = combined ? stravaActivities.flatMap((entry) => entry.points || []) : activity.points || [];
    matchStravaRoute(distanceMeters, points, combined ? "combined distance" : "activity");
    const heading = el("strong", "", combined ? `${stravaActivities.length} activities combined` : `${activity.name}${activity.date ? ` · ${activity.date}` : ""}`);
    $("strava-results").prepend(heading);
  }
  async function importStravaActivity(file) {
    const results = $("strava-results");
    try {
      const extension = file.name.split(".").pop().toLowerCase();
      if (extension === "zip") {
        const entries = await unzipTextEntries(file);
        const csv = entries.find((entry) => /(?:^|\/)activities\.csv$/i.test(entry.name)) ||
          entries.find((entry) => /\.csv$/i.test(entry.name));
        if (csv) stravaActivities = parseStravaCsv(csv.text);
        else {
          const track = entries.find((entry) => /\.(?:gpx|tcx)$/i.test(entry.name));
          if (!track) throw new Error("No Strava activities CSV or GPS track was found in this ZIP export.");
          stravaActivities = parseTrackFile(track.text, track.name.split(".").pop().toLowerCase());
        }
      } else if (extension === "gpx" || extension === "tcx") {
        stravaActivities = parseTrackFile(await file.text(), extension);
      } else if (extension === "csv") {
        stravaActivities = parseStravaCsv(await file.text());
      } else {
        const text = await file.text();
        const activity = JSON.parse(text);
        const values = Array.isArray(activity) ? activity : [activity];
        stravaActivities = values.map((record, index) => {
          const polyline = record.map?.summary_polyline || record.summary_polyline || record.map?.polyline;
          return {
            name: record.name || record.activity_name || `Activity ${index + 1}`,
            date: record.start_date_local || record.start_date || "",
            distanceMeters: Number(record.distance || record.distance_meters || 0),
            points: typeof polyline === "string" && polyline ? decodePolyline(polyline) : []
          };
        }).filter((activity) => Number.isFinite(activity.distanceMeters) && activity.distanceMeters > 0);
      }
      if (!stravaActivities.length) throw new Error("No activities with a usable distance were found.");
      const selector = $("strava-activity");
      selector.replaceChildren(...stravaActivities.map((activity, index) => new Option(
        `${activity.name}${activity.date ? ` · ${activity.date}` : ""} · ${(activity.distanceMeters / 1000).toFixed(1)} km`, String(index)
      )));
      const label = $("strava-activity-label");
      label.classList.toggle("hidden", stravaActivities.length < 2);
      $("strava-total-label").classList.toggle("hidden", stravaActivities.length < 2);
      $("strava-total-distance").checked = false;
      selector.value = String(stravaActivities.reduce((best, activity, index) =>
        activity.distanceMeters > stravaActivities[best].distanceMeters ? index : best, 0));
      showStravaActivity(Number(selector.value));
    } catch (error) {
      console.error("Strava activity import failed.", error);
      results.replaceChildren(el("div", "empty-row", error.message || "Could not read this Strava activity file."));
    }
  }
  let menuClickCount = 0;
  let menuClickReset;
  async function zoomToNearestAirport() {
    try {
      const { lat, lon } = settings.location;
      const response = await fetch(`/api/nearest-airport?${new URLSearchParams({ lat: String(lat), lon: String(lon) })}`);
      const airport = await response.json();
      if (!response.ok) throw new Error(airport.error?.message || `Airport lookup returned HTTP ${response.status}`);
      if (!map) return;
      setPage("map-page");
      map.flyTo({ center: [airport.lon, airport.lat], zoom: 10, duration: 1200 });
      showMessage(`Nearest airport: ${airport.name} · ${airport.distanceKm.toFixed(1)} km`);
    } catch (error) {
      console.error("Nearest airport lookup failed.", error);
      showMessage("The nearest airport could not be found right now.");
    }
  }
  async function toggleMapFullscreen() {
    const mapCard = $("map-card");
    const cssFullscreen = document.body.classList.contains("fullscreen-map-mode");
    const useCssFullscreen = (enabled) => {
      document.body.classList.toggle("fullscreen-map-mode", enabled);
      requestAnimationFrame(() => map?.resize());
    };
    if (document.fullscreenElement === mapCard) {
      try {
        await document.exitFullscreen();
      } catch {
        useCssFullscreen(true);
      }
      return;
    }
    if (cssFullscreen) return useCssFullscreen(false);
    if (!document.fullscreenEnabled || typeof mapCard.requestFullscreen !== "function") return useCssFullscreen(true);
    try {
      await mapCard.requestFullscreen();
      requestAnimationFrame(() => map?.resize());
    } catch {
      useCssFullscreen(true);
    }
  }
  async function toggleWebsiteFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen?.();
    } catch (error) {
      console.error("Website fullscreen mode could not start.", error);
      showMessage("Fullscreen is unavailable in this browser.");
    }
  }
  async function openCastDisplay() {
    const { lat, lon, name } = settings.location;
    const url = `${location.origin}/cast?${new URLSearchParams({ lat: String(lat), lon: String(lon), name })}`;
    try {
      if ("PresentationRequest" in window) {
        const presentation = new PresentationRequest([url]);
        await presentation.start();
        return;
      }
    } catch (error) {
      console.info("External presentation could not start; opening the standalone display.", error);
    }
    const display = window.open(url, "aeroam-standby-display", "popup,width=1280,height=800");
    if (!display) {
      try { await navigator.clipboard.writeText(url); } catch (error) { console.error("Could not copy cast display URL.", error); }
      showMessage("The standby display URL was copied if clipboard access is available. Open it on your receiving screen.");
      return;
    }
    display.focus();
    showMessage("Standalone standby display opened. It refreshes independently while the AeroAM server is online.");
  }

  async function searchLocation(query) {
    const trimmed = query.trim();
    if (!trimmed) return;
    const coordinateMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordinateMatch) {
      const lat = Number(coordinateMatch[1]), lon = Number(coordinateMatch[2]);
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        showMessage("Coordinates must be within latitude −90…90 and longitude −180…180.");
        return;
      }
      await selectLocation({ lat, lon, name: `${lat.toFixed(2)}, ${lon.toFixed(2)}` });
      return;
    }
    const resultBox = $("search-results");
    resultBox.replaceChildren(el("button", "", "Searching locations…"));
    setAnimatedMenu(resultBox, true);
    try {
      const params = new URLSearchParams({ q: trimmed });
      const response = await fetch(`/api/geocode?${params}`);
      if (!response.ok) throw new Error(`Location search returned HTTP ${response.status}`);
      const results = await response.json();
      resultBox.replaceChildren();
      if (!results.length) resultBox.append(el("button", "", "No matching places found."));
      for (const place of results) {
        const button = el("button");
        button.append(el("span", "", place.name || place.display_name.split(",")[0]), el("small", "", place.display_name));
        button.addEventListener("click", () => {
          setAnimatedMenu(resultBox, false);
          selectLocation({ lat: Number(place.lat), lon: Number(place.lon), name: place.display_name.split(",").slice(0, 2).join(",") });
        });
        resultBox.append(button);
      }
    } catch (error) {
      console.error("Location search failed.", error);
      resultBox.replaceChildren(el("button", "", "Location search is temporarily unavailable."));
    }
  }
  async function selectLocation(location) {
    locationSelectionVersion += 1;
    settings.location = { ...location, updatedAt: Number(location.updatedAt) || Date.now() };
    saveSettings();
    setLocationLabel();
    if (map) map.flyTo({ center: [location.lon, location.lat], zoom: Math.max(map.getZoom(), 7), duration: 1300 });
    await updateWeather();
  }
  function geolocate(silent = false) {
    if (!navigator.geolocation) {
      if (!silent) showMessage("This browser does not support geolocation. Showing Cork, Ireland.");
      return;
    }
    $("locate-button").classList.add("active");
    const selectionVersion = locationSelectionVersion;
    navigator.geolocation.getCurrentPosition(async (position) => {
      if (selectionVersion !== locationSelectionVersion) {
        $("locate-button").classList.remove("active");
        return;
      }
      const location = { lat: position.coords.latitude, lon: position.coords.longitude, name: "My location", updatedAt: position.timestamp };
      await selectLocation(location);
      $("locate-button").classList.remove("active");
    }, (error) => {
      $("locate-button").classList.remove("active");
      const reasons = { 1: "Location permission was denied.", 2: "Your location could not be determined.", 3: "Location request timed out." };
      if (!silent) showMessage(reasons[error.code] || "Unable to get your location.");
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }

  function setStandby(enabled) {
    settings.standby = enabled;
    if (enabled) {
      setAnimatedMenu($("workspace-menu"), false);
      $("workspace-button").setAttribute("aria-expanded", "false");
      closeSettings();
      $("detail-panel").classList.remove("open");
      $("detail-panel").setAttribute("aria-hidden", "true");
      $("panel-scrim").classList.remove("open");
    }
    document.body.classList.toggle("standby-mode", enabled);
    $("standby-overlay").classList.toggle("hidden", !enabled);
    $("standby-button").classList.toggle("active", enabled);
    $("setting-standby").checked = enabled;
    $("media-box").classList.toggle("hidden", enabled);
    if (map) {
      for (const interaction of ["scrollZoom", "dragPan", "doubleClickZoom", "touchZoomRotate", "boxZoom", "keyboard"]) {
        map[interaction][enabled ? "disable" : "enable"]();
      }
      requestAnimationFrame(() => {
        map.resize();
        if (enabled) {
          const tracked = settings.trackAircraft ? aircraft.find((flight) => flight.icao === selectedIcao) : null;
          const center = tracked ? [tracked.lon, tracked.lat] : sharedFlightCenter || [settings.location.lon, settings.location.lat];
          map.easeTo({ center, duration: 900, essential: false });
        }
        refreshAircraft();
        updateAirports();
      });
    }
    $("standby-clock").className = `standby-time ${settings.clockStyle}`;
    saveSettings();
    renderAircraft();
  }
  function setClockDisplay(element, date, seconds = false) {
    const formatted = formatClock(date);
    const match = settings.clockFormat === "12" ? formatted.match(/^(.*?)\s+(AM|PM)$/i) : null;
    const time = match ? match[1] : formatted;
    element.replaceChildren(document.createTextNode(seconds
      ? `${time}:${String(date.getSeconds()).padStart(2, "0")}`
      : time));
    if (match) element.append(el("span", "clock-period", match[2].toUpperCase()));
  }
  function updateClock() {
    const now = new Date();
    setClockDisplay($("header-clock"), now, true);
    setClockDisplay($("mini-clock"), now);
    $("clock-date").textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    setClockDisplay($("standby-clock"), now);
    $("standby-date").textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
    $("standby-clock").className = `standby-time ${settings.clockStyle}`;
    $("mini-clock").className = `mini-clock ${settings.clockStyle}`;
    $("weather-toggle").classList.toggle("active", settings.weather);
    $("sunrise").parentElement.parentElement.classList.toggle("hidden", !settings.sun);
    document.querySelector(".weather-main").classList.toggle("hidden", !settings.weather);
    document.querySelector(".weather-stats").classList.toggle("hidden", !settings.weather);
    $("standby-weather").classList.toggle("hidden", !settings.weather || !weatherData);
    syncNowPlaying();
  }
  function syncNowPlaying() {
    const active = settings.nowPlaying && Boolean(nowPlayingTitle);
    const nowLabel = active ? `Now Playing • ${nowPlayingTitle || nowPlayingKind} • ${nowPlayingKind}` : "";
    $("dashboard-now-playing").textContent = nowLabel;
    $("dashboard-now-playing").classList.toggle("hidden", !active);
    $("standby-now-playing").textContent = nowLabel;
    $("standby-now-playing").classList.toggle("hidden", !active);
    $("standby-weather").classList.toggle("rotation-visible", settings.weather && !nowPlayingAlternate);
    $("standby-now-playing").classList.toggle("rotation-visible", active && nowPlayingAlternate);
    $("standby-weather").setAttribute("aria-hidden", String(!settings.weather || nowPlayingAlternate));
    $("standby-now-playing").setAttribute("aria-hidden", String(!active || !nowPlayingAlternate));
    if (active && settings.weather) {
      if (!nowPlayingRotationTimer) {
        nowPlayingRotationTimer = setInterval(() => {
          nowPlayingAlternate = !nowPlayingAlternate;
          $("standby-weather").classList.toggle("rotation-visible", !nowPlayingAlternate);
          $("standby-now-playing").classList.toggle("rotation-visible", nowPlayingAlternate);
          $("standby-weather").setAttribute("aria-hidden", String(nowPlayingAlternate));
          $("standby-now-playing").setAttribute("aria-hidden", String(!nowPlayingAlternate));
        }, 60_000);
      }
    } else {
      clearInterval(nowPlayingRotationTimer);
      nowPlayingRotationTimer = undefined;
      nowPlayingAlternate = false;
      $("standby-weather").classList.toggle("rotation-visible", settings.weather);
      $("standby-now-playing").classList.remove("rotation-visible");
      $("standby-weather").setAttribute("aria-hidden", String(!settings.weather));
      $("standby-now-playing").setAttribute("aria-hidden", "true");
    }
  }
  function setNowPlaying(kind, title = "", active = true) {
    if (active) playingMedia.set(kind, title);
    else playingMedia.delete(kind);
    const current = [...playingMedia.entries()].at(-1) || ["", ""];
    [nowPlayingKind, nowPlayingTitle] = current;
    syncNowPlaying();
  }
  function applyTheme() {
    const themes = ["dark", "light", "amoled", "liquid"];
    if (!themes.includes(settings.theme)) settings.theme = "amoled";
    document.body.classList.toggle("light-theme", settings.theme === "light");
    document.body.classList.remove(...themes.map((theme) => `theme-${theme}`));
    document.body.classList.add(`theme-${settings.theme}`);
    $("setting-theme").value = settings.theme;
    const resolvedAccent = settings.autoAccent ? (settings.theme === "light" ? "#14181d" : "#ffffff") : settings.accent;
    document.documentElement.style.setProperty("--accent", resolvedAccent);
    $("setting-accent").value = resolvedAccent;
    document.querySelectorAll("[data-accent]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.accent === resolvedAccent)));
    $("setting-auto-accent").checked = settings.autoAccent;
    $("setting-accent").disabled = settings.autoAccent;
    document.querySelectorAll("[data-accent]").forEach((button) => { button.disabled = settings.autoAccent; });
    if (map && currentMapTheme !== settings.theme) {
      map.setStyle(settings.theme === "light" ? "https://tiles.openfreemap.org/styles/bright" : "https://tiles.openfreemap.org/styles/dark");
      currentMapTheme = settings.theme;
    }
    if (map?.getLayer("aircraft-trail-line")) map.setPaintProperty("aircraft-trail-line", "line-color", resolvedAccent);
  }
  function installAccentControls() {
    const themeRow = $("setting-theme").closest(".select-row");
    const row = el("label", "accent-setting");
    row.append(el("span", "", "Accent colour"));
    const options = el("div", "accent-swatches");
    for (const [label, colour] of [["Blue", "#8da8ff"], ["Orange", "#ff9e57"], ["Red", "#f07878"], ["Purple", "#c39bff"], ["Yellow", "#f0cf69"]]) {
      const swatch = el("button");
      swatch.type = "button";
      swatch.dataset.accent = colour;
      swatch.setAttribute("aria-label", `${label} accent`);
      swatch.style.setProperty("--swatch", colour);
      options.append(swatch);
    }
    const picker = document.createElement("input");
    picker.id = "setting-accent";
    picker.type = "color";
    picker.setAttribute("aria-label", "Custom accent colour");
    options.append(picker);
    row.append(options);
    themeRow.after(row);
  }
  function installColumnControls() {
    const tableWrap = document.querySelector(".table-wrap");
    document.querySelector(".aircraft-table thead").id = "aircraft-table-head";
    const tools = el("div", "board-tools");
    const button = el("button", "toolbar-button", "☷ Columns");
    button.id = "columns-button";
    button.type = "button";
    const menu = el("div", "column-menu hidden");
    menu.id = "column-menu";
    menu.setAttribute("aria-label", "Traffic board columns");
    tools.append(button, menu);
    tableWrap.before(tools);
  }
  function syncSettingsControls() {
    for (const key of ["weather", "labels", "airports", "radio", "nowPlaying", "detailed", "standby", "routeTrail", "trackAircraft", "focusFlight"]) {
      const controlKey = ({ nowPlaying: "now-playing", routeTrail: "route-trail", trackAircraft: "track-aircraft", focusFlight: "focus-flight" })[key] || key;
      $(`setting-${controlKey}`).checked = settings[key];
    }
    $("focus-flight-enabled").checked = settings.focusFlight;
    $("focus-flight-from").value = settings.focusFlightFrom;
    $("focus-flight-to").value = settings.focusFlightTo;
    $("focus-flight-region").value = settings.focusFlightRegion;
    $("setting-clock-format").value = settings.clockFormat;
    $("setting-clock-style").value = settings.clockStyle;
    $("labels-button").setAttribute("aria-pressed", String(settings.labels));
    $("airports-button").setAttribute("aria-pressed", String(settings.airports));
    $("trail-button").setAttribute("aria-pressed", String(settings.routeTrail));
    $("radio-controls").classList.toggle("hidden", !settings.radio);
    $("quiz-player-count").value = String(settings.quizPlayerCount || 1);
    $("quiz-same-question").checked = settings.quizSameQuestion;
    $("quiz-timer-enabled").checked = settings.quizTimer;
    $("quiz-time-limit").value = String(settings.quizTimeLimit);
    $("quiz-difficulty").value = settings.quizDifficulty;
    $("setting-startup-page").value = settings.startupPage;
    $("focus-work-duration").value = settings.focusWork;
    $("focus-break-duration").value = settings.focusBreak;
    $("focus-session-count").value = settings.focusSessions;
    applyTheme();
    setLocationLabel();
    setStandby(settings.standby);
    updateClock();
  }

  function openSettings() {
    closeAccount();
    $("settings-drawer").classList.add("open");
    $("settings-drawer").setAttribute("aria-hidden", "false");
    $("settings-scrim").classList.add("open");
  }
  function openAccount() {
    closeSettings();
    updateAccountStatus();
    renderAccountLocations();
    $("account-panel").classList.add("open");
    $("account-panel").setAttribute("aria-hidden", "false");
    $("account-scrim").classList.add("open");
  }
  function closeAccount() {
    $("account-panel").classList.remove("open");
    $("account-panel").setAttribute("aria-hidden", "true");
    $("account-scrim").classList.remove("open");
  }
  function renderColumnMenu() {
    const menu = $("column-menu");
    menu.replaceChildren();
    menu.append(el("div", "column-menu-heading", "VISIBLE COLUMNS"));
    for (const key of columnOrder) {
      const definition = columnDefinitions.find((column) => column.key === key);
      const row = el("label", "column-option");
      row.draggable = true;
      row.dataset.column = key;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = visibleColumns.has(key);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) visibleColumns.add(key);
        else if (visibleColumns.size > 1) visibleColumns.delete(key);
        else {
          checkbox.checked = true;
          return;
        }
        orderedVisibleColumns = columnOrder.filter((column) => visibleColumns.has(column));
        settings.columns = orderedVisibleColumns;
        saveSettings();
        renderTable();
      });
      row.append(checkbox, el("span", "", definition.label), el("span", "drag-handle", "⋮⋮"));
      row.addEventListener("dragstart", (event) => {
        event.dataTransfer.setData("text/plain", key);
        event.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragover", (event) => event.preventDefault());
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        const from = event.dataTransfer.getData("text/plain");
        const to = key;
        if (!from || from === to) return;
        const fromIndex = columnOrder.indexOf(from);
        const toIndex = columnOrder.indexOf(to);
        columnOrder.splice(fromIndex, 1);
        columnOrder.splice(toIndex, 0, from);
        orderedVisibleColumns = columnOrder.filter((column) => visibleColumns.has(column));
        settings.columns = orderedVisibleColumns;
        settings.columnOrder = [...columnOrder];
        saveSettings();
        renderColumnMenu();
        renderTable();
      });
      menu.append(row);
    }
  }
  function closeSettings() {
    $("settings-drawer").classList.remove("open");
    $("settings-drawer").setAttribute("aria-hidden", "true");
    $("settings-scrim").classList.remove("open");
  }
  function closeDetails() {
    $("detail-panel").classList.remove("open");
    $("detail-panel").setAttribute("aria-hidden", "true");
    $("panel-scrim").classList.remove("open");
    selectedIcao = "";
    updateAircraftTrail();
    renderAircraft();
  }
  function setPage(pageId) {
    if (collisionSession && pageId !== "games-page") exitCollisionGame();
    if (atcSession && pageId !== "games-page") exitAtcGame();
    if (flightGameParty.session && pageId !== "games-page") exitFlightGameParty();
    closeAccount();
    document.body.classList.remove("fullscreen-map-mode");
    const previousPage = document.querySelector(".page-view.active");
    const nextPage = $(pageId);
    document.querySelectorAll(".page-view").forEach((page) => page.classList.toggle("active", page.id === pageId));
    if (previousPage !== nextPage && typeof nextPage.animate === "function") {
      nextPage.animate(
        [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "translateY(0)" }],
        { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" }
      );
    }
    document.querySelectorAll(".workspace-menu [data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === pageId));
    const labels = {
      "map-page": ["THE WORLD ABOVE YOU", "Live map"],
      "traffic-page": ["LIVE · YOUR AIRSPACE", "Traffic board"],
      "focus-page": ["A LITTLE TIME FOR YOU", "Focus"],
      "library-page": ["AIRCRAFT REFERENCE", "Aircraft Library"],
      "log-page": ["YOUR TRAVEL HISTORY", "Flight Log"],
      "ar-page": ["LOOK UP AND DISCOVER", "AR Mode"],
      "tools-page": ["USEFUL AVIATION TOOLS", "Tools"],
      "games-page": ["AEROAM GAMES", "Games"],
      "incidents-page": ["EXTERNAL AVIATION NEWS", "Incident feed"],
      "statistics-page": ["CURRENT MAP VIEW", "Live statistics"],
      "admin-page": ["PRIVATE · OWNER ONLY", "Website analytics"],
      "about-page": ["AEROAM", "About"]
    };
    $("page-eyebrow").textContent = labels[pageId][0];
    $("page-title").textContent = labels[pageId][1];
    if (pageId === "games-page") {
      resizeFlightGame();
      queueFlightGameFrame();
      if (!aviationStockGame.loaded && !aviationStockGame.loading) loadAviationStockData();
    } else if (flightGameFrame) {
      cancelAnimationFrame(flightGameFrame);
      flightGameFrame = 0;
      flightGame.lastTimestamp = 0;
    }
    if (pageId !== lastAnalyticsPage) {
      lastAnalyticsPage = pageId;
      if (pageId !== "admin-page") {
        fetch("/api/analytics/page-view", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: `/${pageId}` }),
          keepalive: true
        }).catch((error) => console.error("Page-view analytics request failed.", error));
      }
    }
    setAnimatedMenu($("workspace-menu"), false);
    $("workspace-button").setAttribute("aria-expanded", "false");
    setStandby(false);
    if (pageId === "map-page" && map) setTimeout(() => map.resize(), 50);
    if (pageId === "statistics-page") renderStatistics();
    if (pageId === "traffic-page") enrichTrafficAircraft();
    if (pageId === "incidents-page") loadIncidents();
    if (pageId === "library-page") renderAircraftLibrary();
    if (pageId === "log-page") { renderFlightLog(); renderRecentlyTracked(); }
    if (pageId === "tools-page") updateReplayChoices();
    if (pageId === "admin-page") loadAdminAnalytics();
  }
  function applyStartupPage() {
    const startupPage = collisionInviteCode || atcInviteCode || gapInviteCode ? "games-page" : settings.startupPage;
    if (collisionInviteCode) $("collision-room-code").value = collisionInviteCode;
    if (atcInviteCode) $("atc-room-code").value = atcInviteCode;
    if (gapInviteCode) $("flight-game-party-code-input").value = gapInviteCode;
    const pageId = startupPage === "standby" || startupPage === "fullscreen-map" ? "map-page" : startupPage;
    setPage(pageId);
    if (startupPage === "fullscreen-map") document.body.classList.add("fullscreen-map-mode");
    setStandby(startupPage === "standby");
    requestAnimationFrame(() => map?.resize());
  }

  const wheelScrolls = new Map();
  let activeRootWheelScrolls = 0;
  document.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.deltaY === 0) return;
    const target = event.target instanceof Element ? event.target : event.target.parentElement;
    if (!target || target.closest("input,textarea,select,[contenteditable=true],#map,.collision-map-stage,.atc-map-stage")) return;
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? event.deltaY * 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * window.innerHeight : event.deltaY;
    const root = document.scrollingElement;
    let scroller = target;
    while (scroller && scroller !== root) {
      const style = window.getComputedStyle(scroller);
      const position = scroller.scrollTop;
      const max = scroller.scrollHeight - scroller.clientHeight;
      if (max > 0 && (style.overflowY === "auto" || style.overflowY === "scroll" || style.overflowY === "overlay")
        && (delta < 0 ? position > 0 : position < max)) break;
      scroller = scroller.parentElement;
    }
    if (!scroller || scroller === root) scroller = root;
    const isRoot = scroller === root;
    const position = isRoot ? window.scrollY : scroller.scrollTop;
    const max = isRoot ? root.scrollHeight - window.innerHeight : scroller.scrollHeight - scroller.clientHeight;
    const state = wheelScrolls.get(scroller) || { frame: 0, target: position, start: position, startedAt: 0, isRoot };
    const nextTarget = Math.max(0, Math.min(max, (state.frame ? state.target : position) + delta));
    if (nextTarget === position && !state.frame) return;
    event.preventDefault();
    state.target = nextTarget;
    state.start = position;
    state.startedAt = performance.now();
    if (!state.frame) {
      if (isRoot && activeRootWheelScrolls++ === 0) document.documentElement.classList.add("wheel-scroll-active");
      const animate = (now) => {
        const progress = Math.min(1, (now - state.startedAt) / 360);
        const eased = 1 - Math.pow(1 - progress, 3);
        const value = state.start + (state.target - state.start) * eased;
        if (state.isRoot) window.scrollTo(0, value);
        else scroller.scrollTop = value;
        if (progress < 1) state.frame = requestAnimationFrame(animate);
        else {
          state.frame = 0;
          wheelScrolls.delete(scroller);
          if (state.isRoot && --activeRootWheelScrolls === 0) document.documentElement.classList.remove("wheel-scroll-active");
        }
      };
      state.frame = requestAnimationFrame(animate);
    }
    wheelScrolls.set(scroller, state);
  }, { passive: false });

  $("search-submit").addEventListener("click", () => { clearTimeout(searchTimer); searchLocation($("location-search").value); });
  $("location-search").addEventListener("keydown", (event) => { if (event.key === "Enter") { clearTimeout(searchTimer); searchLocation(event.currentTarget.value); } });
  $("location-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    const query = $("location-search").value.trim();
    if (query.length >= 3 && !/^-?\d/.test(query)) searchTimer = setTimeout(() => searchLocation(query), 1100);
    else setAnimatedMenu($("search-results"), false);
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-wrap")) setAnimatedMenu($("search-results"), false);
  });
  $("locate-button").addEventListener("click", () => geolocate(false));
  $("standby-button").addEventListener("click", () => setStandby(!settings.standby));
  $("standby-exit").addEventListener("click", () => setStandby(false));
  document.addEventListener("contextmenu", (event) => event.preventDefault());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { setStandby(false); closeSettings(); closeAccount(); closeDetails(); }
    if (collisionSession || atcSession || !$("games-page").classList.contains("active") || !["Space", "ArrowUp", "KeyW"].includes(event.code)) return;
    if (event.target.closest("input,textarea,select,button,[contenteditable=true]")) return;
    event.preventDefault();
    flapFlightGame();
  });
  document.addEventListener("keydown", (event) => {
    if (!collisionSession || event.target.closest("input,textarea,select,[contenteditable=true]")) return;
    const direction = collisionDirectionForKey(event.code);
    if (!direction) return;
    event.preventDefault();
    collisionMouseTarget = null;
    if (!collisionHeldDirections.has(direction)) {
      collisionHeldDirections.add(direction);
      requestCollisionPoll();
    }
  });
  document.addEventListener("keyup", (event) => {
    const direction = collisionDirectionForKey(event.code);
    if (direction && collisionHeldDirections.delete(direction)) requestCollisionPoll();
  });
  window.addEventListener("blur", () => {
    if (!collisionHeldDirections.size && !collisionMouseTarget) return;
    collisionHeldDirections.clear();
    collisionMouseTarget = null;
    requestCollisionPoll();
  });
  $("zoom-in").addEventListener("click", () => map?.zoomIn());
  $("zoom-out").addEventListener("click", () => map?.zoomOut());
  $("fullscreen-button").addEventListener("click", toggleMapFullscreen);
  $("admin-analytics-refresh").addEventListener("click", loadAdminAnalytics);
  $("owner-admin-auth").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!$("owner-admin-password").reportValidity()) return;
    adminPassword = $("owner-admin-password").value;
    loadAdminAnalytics();
  });
  $("aero-logo").addEventListener("dblclick", (event) => { event.preventDefault(); toggleWebsiteFullscreen(); });
  $("trail-button").addEventListener("click", () => {
    settings.routeTrail = !settings.routeTrail;
    $("setting-route-trail").checked = settings.routeTrail;
    $("trail-button").setAttribute("aria-pressed", String(settings.routeTrail));
    saveSettings();
    updateAircraftTrail();
  });
  $("labels-button").addEventListener("click", () => {
    settings.labels = !settings.labels;
    $("setting-labels").checked = settings.labels;
    $("labels-button").setAttribute("aria-pressed", String(settings.labels));
    saveSettings(); renderAircraft();
  });
  $("airports-button").addEventListener("click", () => {
    settings.airports = !settings.airports;
    $("setting-airports").checked = settings.airports;
    $("airports-button").setAttribute("aria-pressed", String(settings.airports));
    saveSettings(); updateAirports();
  });
  $("weather-toggle").addEventListener("click", () => {
    settings.weather = !settings.weather;
    $("setting-weather").checked = settings.weather;
    saveSettings(); updateClock();
  });
  document.querySelectorAll(".workspace-menu [data-page]").forEach((button) => button.addEventListener("click", () => {
    menuClickCount = 0;
    clearTimeout(menuClickReset);
    setPage(button.dataset.page);
  }));
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => setPage(button.dataset.go)));
  $("aircraft-search").addEventListener("input", renderTable);
  $("board-refresh").addEventListener("click", refreshAircraft);
  $("airline-filter").addEventListener("change", renderAircraft);
  $("aircraft-type-filter").addEventListener("change", renderAircraft);
  $("radio-station").addEventListener("change", async (event) => {
    const station = radioStations[Number(event.target.value)];
    const player = $("radio-player");
    const embed = $("radio-embed");
    const controls = document.querySelector(".audio-controls");
    embed.replaceChildren();
    embed.classList.add("hidden");
    controls.classList.remove("hidden");
    if (!station) {
      player.pause();
      player.removeAttribute("src");
      player.load();
      setNowPlaying("Radio", "", false);
      updateRadioControls();
      return;
    }
    if (station.externalUrl) {
      player.pause();
      player.removeAttribute("src");
      player.load();
      controls.classList.add("hidden");
      const frame = document.createElement("iframe");
      frame.title = `${station.name} radio player`;
      frame.src = station.externalUrl;
      frame.allow = "autoplay; encrypted-media";
      frame.loading = "lazy";
      frame.referrerPolicy = "no-referrer";
      frame.sandbox = "allow-scripts allow-same-origin allow-forms";
      frame.addEventListener("load", () => setNowPlaying("Radio", station.name.replace(/\s*·\s*official player/i, "")), { once: true });
      embed.replaceChildren(frame);
      embed.classList.remove("hidden");
      updateRadioControls();
      return;
    }
    player.src = station.url;
    try {
      await player.play();
    } catch (error) {
      console.error("Radio playback could not start.", error);
      showMessage("This station could not start playback. Try another stream.");
    }
  });
  $("radio-stop").addEventListener("click", () => {
    $("radio-player").pause();
    $("radio-player").removeAttribute("src");
    $("radio-player").load();
    $("radio-station").value = "";
    $("radio-embed").replaceChildren();
    $("radio-embed").classList.add("hidden");
    document.querySelector(".audio-controls").classList.remove("hidden");
    setNowPlaying("Radio", "", false);
    updateRadioControls();
  });
  $("radio-play-toggle").addEventListener("click", async () => {
    const player = $("radio-player");
    try {
      if (player.paused && player.src) await player.play();
      else if (!player.paused) player.pause();
      else $("radio-station").focus();
    } catch (error) {
      console.error("Radio playback could not start.", error);
      showMessage("This station could not start playback. Try another stream.");
    }
  });
  $("radio-seek").addEventListener("input", (event) => {
    const player = $("radio-player");
    if (Number.isFinite(player.duration) && player.duration > 0) player.currentTime = Number(event.target.value) / 1000 * player.duration;
    updateRadioControls();
  });
  $("radio-volume").addEventListener("input", (event) => { $("radio-player").volume = Number(event.target.value); });
  $("spotify-load").addEventListener("click", loadSpotifyEmbed);
  $("spotify-link").addEventListener("keydown", (event) => { if (event.key === "Enter") loadSpotifyEmbed(); });
  $("spotify-edit").addEventListener("click", () => {
    $("spotify-entry").classList.remove("hidden");
    $("spotify-edit").classList.add("hidden");
    $("spotify-link").focus();
  });
  $("radio-player").addEventListener("play", () => {
    const station = radioStations[Number($("radio-station").value)];
    if (station) setNowPlaying("Radio", station.name);
    updateRadioControls();
  });
  $("radio-player").addEventListener("pause", () => { setNowPlaying("Radio", "", false); updateRadioControls(); });
  $("radio-player").addEventListener("ended", () => { setNowPlaying("Radio", "", false); updateRadioControls(); });
  $("radio-player").addEventListener("timeupdate", updateRadioControls);
  $("radio-player").addEventListener("durationchange", updateRadioControls);
  $("quiz-mode").addEventListener("change", startAirportQuiz);
  $("quiz-next").addEventListener("click", advanceQuiz);
  $("aviation-stock-company").addEventListener("change", () => {
    aviationStockGame.companyId = $("aviation-stock-company").value;
    aviationStockGame.company = null;
    aviationStockGame.dataType = "";
    aviationStockGame.prices = [];
    aviationStockGame.history = [];
    aviationStockGame.nextPrice = null;
    aviationStockGame.revealed = false;
    aviationStockGame.loaded = false;
    aviationStockGame.message = "Loading historical price data…";
    $("aviation-stock-data-label").textContent = "Loading price data…";
    $("aviation-stock-source").textContent = "";
    $("aviation-stock-company-name").textContent = "Loading company…";
    $("aviation-stock-ticker").textContent = "";
    $("aviation-stock-current-price").textContent = "";
    $("aviation-stock-chart").replaceChildren();
    $("aviation-stock-feedback").textContent = aviationStockGame.message;
    loadAviationStockData();
  });
  $("aviation-stock-rise").addEventListener("click", () => predictAviationStock("rise"));
  $("aviation-stock-fall").addEventListener("click", () => predictAviationStock("fall"));
  $("aviation-stock-next").addEventListener("click", startAviationStockRound);
  $("aviation-stock-restart").addEventListener("click", restartAviationStockGame);
  $("collision-solo-start").addEventListener("click", () => startCollisionGame("/api/games/collision/solo"));
  $("collision-room-create").addEventListener("click", () => startCollisionGame("/api/games/collision/rooms"));
  $("collision-room-join").addEventListener("click", () => {
    let code;
    try {
      code = roomCodeFromInput($("collision-room-code").value);
    } catch (error) {
      setCollisionLobbyStatus(error.message, true);
      return;
    }
    startCollisionGame(`/api/games/collision/rooms/${encodeURIComponent(code)}/join`);
  });
  $("collision-room-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("collision-room-join").click();
  });
  $("collision-game-exit").addEventListener("click", () => exitCollisionGame());
  $("collision-invite-copy").addEventListener("click", async () => {
    const invite = $("collision-invite-link");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(invite.value);
      setCollisionSessionStatus("Invitation link copied.");
    } catch (error) {
      invite.focus();
      invite.select();
      setCollisionSessionStatus("Invite link selected · copy it to share.");
    }
  });
  $("atc-airport-search").addEventListener("input", (event) => {
    clearTimeout(atcAirportSearchTimer);
    atcAirportRequestController?.abort();
    atcSelectedAirport = null;
    $("atc-selected-airport").textContent = "Choose an airport to begin.";
    const query = event.currentTarget.value.trim();
    if (query.length < 2) {
      $("atc-airport-results").classList.add("hidden");
      return;
    }
    setAtcLobbyStatus("Searching airports…");
    atcAirportSearchTimer = setTimeout(() => searchAtcAirports(query), 300);
  });
  $("atc-solo-start").addEventListener("click", () => startAtcGame("/api/games/atc/solo"));
  $("atc-room-create").addEventListener("click", () => startAtcGame("/api/games/atc/rooms"));
  $("atc-room-join").addEventListener("click", () => {
    let code;
    try {
      code = roomCodeFromInput($("atc-room-code").value, "atcRoom");
    } catch (error) {
      setAtcLobbyStatus(error.message, true);
      return;
    }
    startAtcGame(`/api/games/atc/rooms/${encodeURIComponent(code)}/join`);
  });
  $("atc-room-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("atc-room-join").click();
  });
  $("atc-game-exit").addEventListener("click", () => exitAtcGame());
  document.querySelectorAll("[data-atc-map-view]").forEach((button) => {
    button.addEventListener("click", () => setAtcMapView(button.dataset.atcMapView));
  });
  $("atc-land").addEventListener("click", () => issueAtcClearance("land"));
  $("atc-takeoff").addEventListener("click", () => issueAtcClearance("takeoff"));
  $("atc-go-around").addEventListener("click", () => issueAtcClearance("go-around"));
  $("atc-invite-copy").addEventListener("click", async () => {
    const invite = $("atc-invite-link");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(invite.value);
      setAtcSessionStatus("Invitation link copied.");
    } catch (error) {
      invite.focus();
      invite.select();
      setAtcSessionStatus("Invite link selected · copy it to share.");
    }
  });
  document.querySelectorAll("[data-collision-direction]").forEach((button) => {
    const direction = button.dataset.collisionDirection;
    button.addEventListener("pointerdown", (event) => {
      if (!collisionSession) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      collisionMouseTarget = null;
      if (!collisionHeldDirections.has(direction)) {
        collisionHeldDirections.add(direction);
        requestCollisionPoll();
      }
    });
    const release = () => {
      if (collisionHeldDirections.delete(direction)) requestCollisionPoll();
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });
  $("collision-map-stage").addEventListener("pointermove", steerCollisionWithMouse);
  $("flight-game-canvas").addEventListener("pointerdown", (event) => {
    event.preventDefault();
    $("flight-game-canvas").focus({ preventScroll: true });
    flapFlightGame();
  });
  $("flight-game-flap").addEventListener("click", flapFlightGame);
  $("flight-game-restart").addEventListener("click", startFlightGame);
  $("flight-game-party-create").addEventListener("click", () => startFlightGameParty("/api/games/gap/rooms"));
  $("flight-game-party-join").addEventListener("click", () => {
    let code;
    try {
      code = roomCodeFromInput($("flight-game-party-code-input").value, "gapRoom");
    } catch (error) {
      setFlightGamePartyLobbyStatus(error.message, true);
      return;
    }
    startFlightGameParty(`/api/games/gap/rooms/${encodeURIComponent(code)}/join`);
  });
  $("flight-game-party-code-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("flight-game-party-join").click();
  });
  $("flight-game-party-leave").addEventListener("click", () => exitFlightGameParty());
  $("flight-game-party-copy").addEventListener("click", async () => {
    const invite = $("flight-game-invite-link");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(invite.value);
      setFlightGamePartySessionStatus("Invitation link copied.");
    } catch (error) {
      invite.focus();
      invite.select();
      setFlightGamePartySessionStatus("Invite link selected · copy it to share.");
    }
  });
  $("quiz-player-count").addEventListener("change", (event) => {
    settings.quizPlayerCount = Number(event.target.value);
    saveSettings();
    configureQuizPlayers();
  });
  $("quiz-same-question").addEventListener("change", (event) => {
    settings.quizSameQuestion = event.target.checked;
    saveSettings();
    startQuizRound();
  });
  $("quiz-timer-enabled").addEventListener("change", (event) => {
    settings.quizTimer = event.target.checked;
    saveSettings();
    startQuizRound();
  });
  $("quiz-reset").addEventListener("click", () => {
    quizPlayers.forEach((player) => { player.score = 0; });
    saveSettings();
    renderQuizScoreboard();
    startQuizRound();
  });
  $("quiz-show-map").addEventListener("click", () => {
    const airport = quizRoundAirports[quizPlayerIndex];
    if (!airport) return;
    setPage("map-page");
    map?.flyTo({ center: [airport.lon, airport.lat], zoom: 10, duration: 1200 });
  });
  $("incidents-refresh").addEventListener("click", () => loadIncidents(true));
  $("incident-sort").addEventListener("change", (event) => {
    incidentSort = event.target.value;
    renderIncidentReports();
  });
  $("statistics-refresh").addEventListener("click", renderStatistics);
  document.querySelectorAll("[data-sort]").forEach((button) => button.addEventListener("click", () => {
    const key = button.dataset.sort;
    sortAscending = sortKey === key ? !sortAscending : true;
    sortKey = key; renderTable();
  }));
  $("detail-close").addEventListener("click", closeDetails);
  $("detail-share").addEventListener("click", shareSelectedAircraft);
  $("panel-scrim").addEventListener("click", closeDetails);
  $("workspace-button").addEventListener("click", () => {
    menuClickCount += 1;
    clearTimeout(menuClickReset);
    menuClickReset = setTimeout(() => { menuClickCount = 0; }, 1800);
    if (menuClickCount >= 4) {
      menuClickCount = 0;
      setAnimatedMenu($("workspace-menu"), false);
      $("workspace-button").setAttribute("aria-expanded", "false");
      zoomToNearestAirport();
      return;
    }
    const menu = $("workspace-menu");
    const open = !menu.classList.contains("menu-open");
    setAnimatedMenu(menu, open);
    $("workspace-button").setAttribute("aria-expanded", String(open));
  });
  $("menu-settings").addEventListener("click", () => {
    menuClickCount = 0;
    clearTimeout(menuClickReset);
    setAnimatedMenu($("workspace-menu"), false);
    $("workspace-button").setAttribute("aria-expanded", "false");
    setStandby(false);
    openSettings();
  });
  $("menu-account").addEventListener("click", () => {
    menuClickCount = 0;
    clearTimeout(menuClickReset);
    setAnimatedMenu($("workspace-menu"), false);
    $("workspace-button").setAttribute("aria-expanded", "false");
    openAccount();
  });
  $("menu-cast").addEventListener("click", () => {
    menuClickCount = 0;
    clearTimeout(menuClickReset);
    setAnimatedMenu($("workspace-menu"), false);
    $("workspace-button").setAttribute("aria-expanded", "false");
    openCastDisplay();
  });
  $("settings-close").addEventListener("click", closeSettings);
  $("settings-scrim").addEventListener("click", closeSettings);
  $("account-close").addEventListener("click", closeAccount);
  $("account-scrim").addEventListener("click", closeAccount);
  $("account-email-sign-in").addEventListener("click", () => signInWithEmail(false));
  $("account-email-sign-up").addEventListener("click", () => signInWithEmail(true));
  $("account-sign-out").addEventListener("click", signOutAccount);
  $("account-save-location").addEventListener("click", saveCurrentLocationToAccount);
  const settingsMap = { "setting-weather": "weather", "setting-labels": "labels", "setting-airports": "airports", "setting-detailed": "detailed", "setting-route-trail": "routeTrail", "setting-track-aircraft": "trackAircraft", "setting-focus-flight": "focusFlight" };
  for (const [id, key] of Object.entries(settingsMap)) {
    $(id).addEventListener("change", (event) => {
      settings[key] = event.target.checked;
      saveSettings(); syncSettingsControls();
      if (key === "labels") renderAircraft();
      if (key === "airports") updateAirports();
      if (key === "routeTrail") updateAircraftTrail();
      if (key === "focusFlight") renderFocus();
      if (key === "trackAircraft" && event.target.checked && settings.standby && selectedIcao) {
        const tracked = aircraft.find((flight) => flight.icao === selectedIcao);
        if (tracked) map?.easeTo({ center: [tracked.lon, tracked.lat], duration: 800 });
      }
      if (key === "detailed" && selectedIcao) openAircraft(selectedIcao);
    });
  }
  $("setting-radio").addEventListener("change", (event) => {
    settings.radio = event.target.checked;
    $("radio-controls").classList.toggle("hidden", !settings.radio);
    if (!settings.radio) $("radio-stop").click();
    saveSettings();
  });
  $("setting-now-playing").addEventListener("change", (event) => {
    settings.nowPlaying = event.target.checked;
    saveSettings();
    syncNowPlaying();
  });
  $("setting-standby").addEventListener("change", (event) => setStandby(event.target.checked));
  $("setting-theme").addEventListener("change", (event) => { settings.theme = event.target.value; applyTheme(); saveSettings(); });
  $("setting-startup-page").addEventListener("change", (event) => {
    settings.startupPage = event.target.value;
    saveSettings();
  });
  $("setting-auto-accent").addEventListener("change", (event) => {
    settings.autoAccent = event.target.checked;
    applyTheme();
    saveSettings();
  });
  installAccentControls();
  installColumnControls();
  $("setting-accent").value = settings.accent;
  document.querySelectorAll("[data-accent]").forEach((button) => button.addEventListener("click", () => {
    settings.accent = button.dataset.accent;
    settings.autoAccent = false;
    $("setting-auto-accent").checked = false;
    $("setting-accent").value = settings.accent;
    applyTheme(); saveSettings();
  }));
  $("setting-accent").addEventListener("input", (event) => {
    settings.accent = event.target.value;
    settings.autoAccent = false;
    $("setting-auto-accent").checked = false;
    applyTheme(); saveSettings();
  });
  $("setting-clock-format").addEventListener("change", (event) => { settings.clockFormat = event.target.value; saveSettings(); updateClock(); });
  $("setting-clock-style").addEventListener("change", (event) => { settings.clockStyle = event.target.value; saveSettings(); updateClock(); });
  $("focus-flight-enabled").addEventListener("change", (event) => {
    settings.focusFlight = event.target.checked;
    saveSettings();
    $("setting-focus-flight").checked = settings.focusFlight;
    renderFocus();
  });
  for (const [id, key] of [["focus-flight-from", "focusFlightFrom"], ["focus-flight-to", "focusFlightTo"], ["focus-flight-region", "focusFlightRegion"]]) {
    $(id).addEventListener("change", (event) => {
      settings[key] = event.target.value.trim();
      saveSettings();
    });
  }
  $("save-location").addEventListener("click", () => searchLocation($("setting-location").value));
  $("focus-start").addEventListener("click", toggleFocusTimer);
  $("focus-reset").addEventListener("click", () => {
    clearInterval(focusInterval);
    focusRunning = false;
    focusRemaining = focusDuration();
    focusFlightRoute = null;
    focusFlightElapsedMs = 0;
    focusFlightStartedAt = 0;
    renderFocus();
  });
  $("focus-save").addEventListener("click", saveFocusSettings);
  document.querySelectorAll("[data-focus-mode]").forEach((button) => button.addEventListener("click", () => {
    clearInterval(focusInterval);
    focusRunning = false;
    setFocusMode(button.dataset.focusMode);
  }));
  $("aircraft-library-search").addEventListener("input", renderAircraftLibrary);
  $("flight-log-add").addEventListener("click", () => openFlightLogForm());
  $("flight-log-save").addEventListener("click", saveFlightLog);
  $("flight-log-cancel").addEventListener("click", closeFlightLogForm);
  $("log-periods").addEventListener("click", (event) => {
    const button = event.target.closest("[data-period]");
    if (!button) return;
    logPeriod = button.dataset.period;
    renderFlightLog();
  });
  $("ar-start").addEventListener("click", startAR);
  $("ar-stop").addEventListener("click", stopAR);
  $("airport-time-search-button").addEventListener("click", () => searchAirportTime($("airport-time-search").value));
  $("airport-time-search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchAirportTime(event.currentTarget.value);
  });
  $("carbon-calculate").addEventListener("click", compareCarbon);
  $("carbon-distance").addEventListener("input", compareCarbon);
  $("carbon-aircraft-model").addEventListener("change", compareCarbon);
  $("carbon-car-model").addEventListener("change", compareCarbon);
  $("replay-aircraft").addEventListener("change", renderReplayPoint);
  $("replay-time").addEventListener("input", renderReplayPoint);
  $("replay-show-map").addEventListener("click", showReplayOnMap);
  $("strava-file").addEventListener("change", (event) => {
    const [file] = event.target.files || [];
    if (file) importStravaActivity(file);
  });
  $("strava-activity").addEventListener("change", (event) => showStravaActivity(Number(event.target.value)));
  $("strava-total-distance").addEventListener("change", () => showStravaActivity(Number($("strava-activity").value)));
  $("quiz-difficulty").addEventListener("change", (event) => {
    settings.quizDifficulty = event.target.value;
    saveSettings();
    startQuizRound();
  });
  $("quiz-time-limit").addEventListener("change", (event) => {
    settings.quizTimeLimit = Number(event.target.value) || 20;
    saveSettings();
    startQuizRound();
  });
  $("columns-button").addEventListener("click", () => {
    renderColumnMenu();
    setAnimatedMenu($("column-menu"), $("column-menu").classList.contains("hidden"));
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".board-tools")) setAnimatedMenu($("column-menu"), false);
    if (!event.target.closest(".workspace-menu-wrap")) {
      setAnimatedMenu($("workspace-menu"), false);
      $("workspace-button").setAttribute("aria-expanded", "false");
    }
  });
  const arSupported = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches && Boolean(navigator.mediaDevices?.getUserMedia);
  document.querySelector(".ar-menu-item").classList.toggle("hidden", !arSupported);
  window.addEventListener("pagehide", stopAR);
  window.addEventListener("pagehide", () => {
    if (!collisionSession) return;
    collisionApi(`/api/games/collision/rooms/${encodeURIComponent(collisionSession.roomId)}/leave`, {
      method: "POST", token: collisionSession.token, body: {}, keepalive: true
    }).catch((error) => console.error("Could not notify the game server before leaving the page.", error));
  });
  window.addEventListener("pagehide", () => {
    if (!atcSession) return;
    collisionApi(`/api/games/atc/rooms/${encodeURIComponent(atcSession.roomId)}/leave`, {
      method: "POST", token: atcSession.token, body: {}, keepalive: true
    }).catch((error) => console.error("Could not notify the ATC server before leaving the page.", error));
  });
  window.addEventListener("pagehide", () => {
    if (!flightGameParty.session) return;
    collisionApi(`/api/games/gap/rooms/${encodeURIComponent(flightGameParty.session.roomId)}/leave`, {
      method: "POST", token: flightGameParty.session.token, body: {}, keepalive: true
    }).catch((error) => console.error("Could not notify the Gap flight party before leaving the page.", error));
  });
  window.addEventListener("orientationchange", () => setTimeout(() => {
    map?.resize();
    resizeFlightGame();
    refreshAircraft();
  }, 180));
  window.addEventListener("resize", () => { map?.resize(); resizeFlightGame(); });
  syncSettingsControls();
  renderColumnMenu();
  renderStatistics();
  renderTable();
  renderAircraftLibrary();
  renderFlightLog();
  renderRecentlyTracked();
  renderFocus();
  renderCollisionAchievements();
  updateReplayChoices();
  renderAccountLocations();
  compareCarbon();
  configureQuizPlayers();
  initializeMap();
  applyStartupPage();
  loadAirportQuizPool();
  loadRadioStations();
  updateWeather();
  updateClock();
  $("radio-player").volume = Number($("radio-volume").value);
  updateRadioControls();
  appReady = true;
  initializeAccount();
  setInterval(updateClock, 1000);
})();
