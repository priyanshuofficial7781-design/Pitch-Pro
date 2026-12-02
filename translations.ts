/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SupportedLanguage } from '../types/pitchpro';

export interface TranslationDictionary {
  slogan: string;
  languageName: string;
  livePortal: string;
  adminPortal: string;
  franchisePortal: string;
  auctioneerPortal: string;
  scorerPortal: string;
  signIn: string;
  signOut: string;
  installApp: string;
  offlineNotice: string;
  offlineWriteBlocked: string;
  liveMatches: string;
  auctionUpdates: string;
  fixtures: string;
  results: string;
  pointsTable: string;
  squadsPublic: string;
  playerStats: string;
  announcements: string;
  matchesHub: string;
  // Common UI & Status
  loading: string;
  save: string;
  cancel: string;
  approve: string;
  reject: string;
  deleteLabel: string;
  exportCsv: string;
  exportJson: string;
  activeTournament: string;
  noTournamentPublished: string;
  // Auth & Access
  authRequiredTitle: string;
  requestAccess: string;
  resetPassword: string;
  accountSuspendedNotice: string;
  noPublicAdminSignup: string;
  // Admin Sections
  overview: string;
  tournamentsConfig: string;
  franchisesUsers: string;
  playersImport: string;
  auctionControls: string;
  matchesFixtures: string;
  reportsBackup: string;
  auditTrail: string;
  // Auction & Draft
  openAuction: string;
  playerDraft: string;
  hybridAuction: string;
  auctionLive: string;
  auctionPaused: string;
  auctionIdle: string;
  auctionCompleted: string;
  startAuction: string;
  pauseAuction: string;
  resumeAuction: string;
  nextPlayer: string;
  acceptBid: string;
  markSold: string;
  markUnsold: string;
  markWithdrawn: string;
  reopenPlayer: string;
  remainingPurse: string;
  basePrice: string;
  currentBid: string;
  highestBidder: string;
  countdown: string;
  soldCount: string;
  unsoldCount: string;
  retainedLabel: string;
  // Scoring & Cricket Terminology
  runs: string;
  wickets: string;
  overs: string;
  target: string;
  crr: string;
  rrr: string;
  extras: string;
  wide: string;
  noBall: string;
  bye: string;
  legBye: string;
  penaltyRuns: string;
  wicketOut: string;
  dotBall: string;
  superOver: string;
  partnerships: string;
  fallOfWickets: string;
  commentary: string;
  submitScorecard: string;
  lockScorecard: string;
  // Standings & Stats
  matchesPlayed: string;
  won: string;
  lost: string;
  tiedNr: string;
  netRunRate: string;
  points: string;
  battingAverage: string;
  strikeRate: string;
  economyRate: string;
  highestScore: string;
  bestBowling: string;
  mvpLeaderboard: string;
  // Errors & Validation
  requiredFieldError: string;
  duplicatePlayerWarning: string;
  ocrUnavailableWarning: string;
}

export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  as: 'অসমীয়া',
};

export const TRANSLATIONS: Record<SupportedLanguage, TranslationDictionary> = {
  en: {
    slogan: 'Every Bid. Every Ball. Every Victory.',
    languageName: 'English',
    livePortal: 'Live Portal',
    adminPortal: 'Admin',
    franchisePortal: 'Franchise',
    auctioneerPortal: 'Auctioneer',
    scorerPortal: 'Scorer',
    signIn: 'Sign In',
    signOut: 'Sign Out',
    installApp: 'Install App',
    offlineNotice: 'Offline Mode — Read-only cached view. Saving changes requires an internet connection.',
    offlineWriteBlocked: 'You are currently offline. Live auction, scoring, and admin changes cannot sync until reconnected.',
    liveMatches: 'Live Matches',
    auctionUpdates: 'Auction Desk',
    fixtures: 'Fixtures',
    results: 'Results',
    pointsTable: 'Points Table',
    squadsPublic: 'Squads & Franchises',
    playerStats: 'Player Stats & Awards',
    announcements: 'Announcements',
    matchesHub: 'Matches Hub',
    loading: 'Loading broadcast data...',
    save: 'Save',
    cancel: 'Cancel',
    approve: 'Approve',
    reject: 'Reject',
    deleteLabel: 'Delete',
    exportCsv: 'Export CSV',
    exportJson: 'Export JSON',
    activeTournament: 'Active Tournament',
    noTournamentPublished: 'No Tournament Published Yet',
    authRequiredTitle: 'Authentication Required',
    requestAccess: 'Request Franchise / Official Access',
    resetPassword: 'Send Password Reset Email',
    accountSuspendedNotice: 'Your account is currently suspended. Contact a Tournament Admin.',
    noPublicAdminSignup: 'Admin privileges cannot be self-assigned. Provision Admins in Firebase Console or via an existing Admin.',
    overview: 'Overview',
    tournamentsConfig: 'Tournaments & Config',
    franchisesUsers: 'Franchises & Accounts',
    playersImport: 'Players & PDF Import',
    auctionControls: 'Auction & Draft Setup',
    matchesFixtures: 'Matches & Fixtures',
    reportsBackup: 'Reports, Stats & Backup',
    auditTrail: 'Audit Trail',
    openAuction: 'Open Auction',
    playerDraft: 'Player Draft',
    hybridAuction: 'Hybrid (Retention + Auction)',
    auctionLive: 'Live Bidding',
    auctionPaused: 'Paused',
    auctionIdle: 'Standby',
    auctionCompleted: 'Completed',
    startAuction: 'Start Auction',
    pauseAuction: 'Pause Auction',
    resumeAuction: 'Resume Auction',
    nextPlayer: 'Select Next Player',
    acceptBid: 'Place Bid',
    markSold: 'Mark SOLD',
    markUnsold: 'Mark UNSOLD',
    markWithdrawn: 'Mark WITHDRAWN',
    reopenPlayer: 'Reopen Player',
    remainingPurse: 'Remaining Purse',
    basePrice: 'Base Price',
    currentBid: 'Current Bid',
    highestBidder: 'Highest Bidder',
    countdown: 'Lot Countdown',
    soldCount: 'Sold',
    unsoldCount: 'Unsold',
    retainedLabel: 'Retained',
    runs: 'Runs',
    wickets: 'Wickets',
    overs: 'Overs',
    target: 'Target',
    crr: 'CRR',
    rrr: 'RRR',
    extras: 'Extras',
    wide: 'Wide',
    noBall: 'No-Ball',
    bye: 'Bye',
    legBye: 'Leg-Bye',
    penaltyRuns: 'Penalty',
    wicketOut: 'Wicket',
    dotBall: 'Dot Ball',
    superOver: 'Super Over',
    partnerships: 'Partnerships',
    fallOfWickets: 'Fall of Wickets',
    commentary: 'Commentary',
    submitScorecard: 'Chief Scorer Submit',
    lockScorecard: 'Admin Lock Scorecard',
    matchesPlayed: 'Played',
    won: 'Won',
    lost: 'Lost',
    tiedNr: 'T/NR',
    netRunRate: 'NRR',
    points: 'Points',
    battingAverage: 'Bat Avg',
    strikeRate: 'Strike Rate',
    economyRate: 'Economy',
    highestScore: 'Highest',
    bestBowling: 'Best Bowl',
    mvpLeaderboard: 'Tournament MVP & Awards',
    requiredFieldError: 'Please complete all required fields before submitting.',
    duplicatePlayerWarning: 'Potential duplicate player detected in this tournament pool.',
    ocrUnavailableWarning: 'No embedded text layer found. Local paid-free OCR is unavailable for scanned image PDFs; please upload a text-based PDF or CSV.',
  },
  hi: {
    slogan: 'हर बोली। हर गेंद। हर जीत।',
    languageName: 'हिन्दी',
    livePortal: 'लाइव पोर्टल',
    adminPortal: 'एडमिन',
    franchisePortal: 'फ्रेंचाइज़ी',
    auctioneerPortal: 'ऑक्शनर',
    scorerPortal: 'स्कोरर',
    signIn: 'साइन इन',
    signOut: 'साइन आउट',
    installApp: 'ऐप इंस्टॉल करें',
    offlineNotice: 'ऑफ़लाइन मोड — केवल कैश्ड डेटा। बदलाव सहेजने के लिए इंटरनेट आवश्यक है।',
    offlineWriteBlocked: 'आप अभी ऑफ़लाइन हैं। इंटरनेट जुड़ने तक लाइव नीलामी, स्कोरिंग या एडमिन बदलाव सिंक नहीं होंगे।',
    liveMatches: 'लाइव मैच',
    auctionUpdates: 'नीलामी मंच',
    fixtures: 'फिक्स्चर',
    results: 'परिणाम',
    pointsTable: 'अंक तालिका',
    squadsPublic: 'स्क्वाड और फ्रेंचाइज़ी',
    playerStats: 'खिलाड़ी आँकड़े और पुरस्कार',
    announcements: 'घोषणाएँ',
    matchesHub: 'मैच हब',
    loading: 'ब्रॉडकास्ट डेटा लोड हो रहा है...',
    save: 'सहेजें',
    cancel: 'रद्द करें',
    approve: 'स्वीकृत करें',
    reject: 'अस्वीकार करें',
    deleteLabel: 'हटाएँ',
    exportCsv: 'CSV निर्यात',
    exportJson: 'JSON निर्यात',
    activeTournament: 'सक्रिय टूर्नामेंट',
    noTournamentPublished: 'अभी कोई टूर्नामेंट प्रकाशित नहीं है',
    authRequiredTitle: 'प्रमाणीकरण आवश्यक है',
    requestAccess: 'फ्रेंचाइज़ी / अधिकारी एक्सेस अनुरोध',
    resetPassword: 'पासवर्ड रीसेट ईमेल भेजें',
    accountSuspendedNotice: 'आपका खाता निलंबित है। कृपया टूर्नामेंट एडमिन से संपर्क करें।',
    noPublicAdminSignup: 'एडमिन अधिकार स्वयं नहीं चुने जा सकते। इन्हें Firebase कंसोल या मौजूदा एडमिन द्वारा दिया जाता है।',
    overview: 'सारांश',
    tournamentsConfig: 'टूर्नामेंट और नियम',
    franchisesUsers: 'फ्रेंचाइज़ी और खाते',
    playersImport: 'खिलाड़ी और PDF आयात',
    auctionControls: 'नीलामी और ड्राफ्ट',
    matchesFixtures: 'मैच और फिक्स्चर',
    reportsBackup: 'रिपोर्ट, आँकड़े और बैकअप',
    auditTrail: 'ऑडिट लॉग',
    openAuction: 'ओपन नीलामी',
    playerDraft: 'प्लेयर ड्राफ्ट',
    hybridAuction: 'हाइब्रिड (रिटेंशन + नीलामी)',
    auctionLive: 'लाइव बोली',
    auctionPaused: 'रुका हुआ',
    auctionIdle: 'प्रतीक्षारत',
    auctionCompleted: 'पूर्ण',
    startAuction: 'नीलामी शुरू करें',
    pauseAuction: 'नीलामी रोकें',
    resumeAuction: 'नीलामी फिर शुरू करें',
    nextPlayer: 'अगला खिलाड़ी चुनें',
    acceptBid: 'बोली लगाएँ',
    markSold: 'बिका घोषित करें',
    markUnsold: 'अनसोल्ड करें',
    markWithdrawn: 'वापस लिया गया',
    reopenPlayer: 'खिलाड़ी पुनः खोलें',
    remainingPurse: 'शेष पर्स',
    basePrice: 'बेस प्राइस',
    currentBid: 'वर्तमान बोली',
    highestBidder: 'शीर्ष बोलीदाता',
    countdown: 'काउंटडाउन',
    soldCount: 'बिके',
    unsoldCount: 'बिना बिके',
    retainedLabel: 'रिटेन किए गए',
    runs: 'रन',
    wickets: 'विकेट',
    overs: 'ओवर',
    target: 'लक्ष्य',
    crr: 'वर्तमान रन रेट',
    rrr: 'आवश्यक रन रेट',
    extras: 'अतिरिक्त रन',
    wide: 'वाइड',
    noBall: 'नो-बॉल',
    bye: 'बाई',
    legBye: 'लेग-बाई',
    penaltyRuns: 'पेनल्टी',
    wicketOut: 'विकेट',
    dotBall: 'डॉट बॉल',
    superOver: 'सुपर ओवर',
    partnerships: 'साझेदारियाँ',
    fallOfWickets: 'विकेट पतन',
    commentary: 'कमेंट्री',
    submitScorecard: 'चीफ स्कोरर सबमिट',
    lockScorecard: 'एडमिन स्कोरकार्ड लॉक',
    matchesPlayed: 'खेले',
    won: 'जीत',
    lost: 'हार',
    tiedNr: 'टाई/रद्द',
    netRunRate: 'नेटरनरेट',
    points: 'अंक',
    battingAverage: 'बल्लेबाज़ी औसत',
    strikeRate: 'स्ट्राइक रेट',
    economyRate: 'इकोनॉमी',
    highestScore: 'उच्चतम स्कोर',
    bestBowling: 'सर्वश्रेष्ठ गेंदबाज़ी',
    mvpLeaderboard: 'टूर्नामेंट MVP और पुरस्कार',
    requiredFieldError: 'कृपया सबमिट करने से पहले सभी आवश्यक फ़ील्ड भरें।',
    duplicatePlayerWarning: 'इस टूर्नामेंट सूची में संभावित डुप्लिकेट खिलाड़ी मिला है।',
    ocrUnavailableWarning: 'PDF में टेक्स्ट लेयर नहीं मिली। स्कैन की गई छवि PDF के लिए नि:शुल्क स्थानीय OCR उपलब्ध नहीं है; कृपया टेक्स्ट PDF या CSV अपलोड करें।',
  },
  as: {
    slogan: 'প্ৰতিটো নিলাম। প্ৰতিটো বল। প্ৰতিটো জয়।',
    languageName: 'অসমীয়া',
    livePortal: 'লাইভ পৰ্টেল',
    adminPortal: 'এডমিন',
    franchisePortal: 'ফ্ৰেঞ্চাইজি',
    auctioneerPortal: 'নিলামকাৰী',
    scorerPortal: 'স্ক’ৰাৰ',
    signIn: 'ছাইন ইন',
    signOut: 'ছাইন আউট',
    installApp: 'এপ্ ইনষ্টল কৰক',
    offlineNotice: 'অফলাইন ম’ড — কেৱল সংৰক্ষিত দৃশ্য। পৰিৱৰ্তন ছিংক কৰিবলৈ ইণ্টাৰনেট প্ৰয়োজন।',
    offlineWriteBlocked: 'আপুনি এতিয়া অফলাইনত আছে। সংযোগ ঘূৰি নহালৈকে নিলাম, স্ক’ৰিং বা এডমিন পৰিৱৰ্তন ছিংক নহ’ব।',
    liveMatches: 'লাইভ মেচ',
    auctionUpdates: 'নিলাম মঞ্চ',
    fixtures: 'মেচ সূচী',
    results: 'ফলাফল',
    pointsTable: 'পইণ্ট তালিকা',
    squadsPublic: 'দল আৰু স্কোৱাড',
    playerStats: 'খেলুৱৈৰ পৰিসংখ্যা আৰু বঁটা',
    announcements: 'ঘোষণা',
    matchesHub: 'মেচ হৱ',
    loading: 'ব্ৰডকাষ্ট তথ্য লোড হৈ আছে...',
    save: 'সংৰক্ষণ কৰক',
    cancel: 'বাতিল কৰক',
    approve: 'অনুমোদন কৰক',
    reject: 'নাকচ কৰক',
    deleteLabel: 'মচি পেলাওক',
    exportCsv: 'CSV ৰপ্তানি',
    exportJson: 'JSON ৰপ্তানি',
    activeTournament: 'সক্ৰিয় প্ৰতিযোগিতা',
    noTournamentPublished: 'এতিয়ালৈকে কোনো প্ৰতিযোগিতা প্ৰকাশ হোৱা নাই',
    authRequiredTitle: 'প্ৰমাণীকৰণ প্ৰয়োজন',
    requestAccess: 'ফ্ৰেঞ্চাইজি / বিষয়াৰ অনুমতি অনুৰোধ',
    resetPassword: 'পাছৱৰ্ড ৰিছেট ইমেইল পঠিয়াওক',
    accountSuspendedNotice: 'আপোনাৰ একাউণ্ট স্থগিত কৰা হৈছে। অনুগ্ৰহ কৰি প্ৰতিযোগিতা এডমিনৰ সৈতে যোগাযোগ কৰক।',
    noPublicAdminSignup: 'এডমিন অধিকাৰ নিজে ল’ব নোৱাৰি। Firebase কনছ’ল বা বৰ্তমান এডমিনৰ দ্বাৰা দিয়া হয়।',
    overview: 'সাৰাংশ',
    tournamentsConfig: 'প্ৰতিযোগিতা আৰু নিয়ম',
    franchisesUsers: 'ফ্ৰেঞ্চাইজি আৰু একাউণ্ট',
    playersImport: 'খেলুৱৈ আৰু PDF আমদানি',
    auctionControls: 'নিলাম আৰু ড্ৰাফ্ট',
    matchesFixtures: 'মেচ আৰু সূচী',
    reportsBackup: 'প্ৰতিবেদন, পৰিসংখ্যা আৰু বেকআপ',
    auditTrail: 'অডিট লগ',
    openAuction: 'মুক্ত নিলাম',
    playerDraft: 'খেলুৱৈ ড্ৰাফ্ট',
    hybridAuction: 'হাইব্ৰিড (ৰিটেইন + নিলাম)',
    auctionLive: 'লাইভ নিলাম চলি আছে',
    auctionPaused: 'বিৰতি',
    auctionIdle: 'প্ৰতীক্ষাৰত',
    auctionCompleted: 'সম্পূৰ্ণ',
    startAuction: 'নিলাম আৰম্ভ কৰক',
    pauseAuction: 'নিলাম স্থগিত কৰক',
    resumeAuction: 'পুনৰ আৰম্ভ কৰক',
    nextPlayer: 'পৰৱৰ্তী খেলুৱৈ নিৰ্বাচন',
    acceptBid: 'নিলাম ডাক দিয়ক',
    markSold: 'বিক্ৰী চিহ্নিত কৰক',
    markUnsold: 'অবিক্ৰীত চিহ্নিত কৰক',
    markWithdrawn: 'প্ৰত্যাহাৰ চিহ্নিত কৰক',
    reopenPlayer: 'খেলুৱৈ পুনৰ মুকলি কৰক',
    remainingPurse: 'বাকী থকা পুঁজি',
    basePrice: 'ভিত্তি মূল্য',
    currentBid: 'বৰ্তমান ডাক',
    highestBidder: 'সৰ্বোচ্চ ডাকদাতা',
    countdown: 'সময় গণনা',
    soldCount: 'বিক্ৰী',
    unsoldCount: 'অবিক্ৰীত',
    retainedLabel: 'ৰখা খেলুৱৈ',
    runs: 'ৰান',
    wickets: 'উইকেট',
    overs: 'অভাৰ',
    target: 'লক্ষ্য',
    crr: 'বৰ্তমান ৰান ৰেট',
    rrr: 'প্ৰয়োজনীয় ৰান ৰেট',
    extras: 'অতিৰিক্ত ৰান',
    wide: 'ৱাইড',
    noBall: 'ন’-বল',
    bye: 'বাই',
    legBye: 'লেগ-বাই',
    penaltyRuns: 'জৰিমনা ৰান',
    wicketOut: 'উইকেট',
    dotBall: 'ডট বল',
    superOver: 'ছুপাৰ অভাৰ',
    partnerships: 'অংশীদাৰিত্ব',
    fallOfWickets: 'উইকেট পতন',
    commentary: 'ধাৰাভাষ্য',
    submitScorecard: 'মুখ্য স্ক’ৰাৰ জমা',
    lockScorecard: 'এডমিন স্ক’ৰকাৰ্ড লক',
    matchesPlayed: 'খেলা',
    won: 'জয়',
    lost: 'পৰাজয়',
    tiedNr: 'টাই/বাতিল',
    netRunRate: 'নেট ৰান ৰেট',
    points: 'পইণ্ট',
    battingAverage: 'বেটিং গড়',
    strikeRate: 'ষ্ট্ৰাইক ৰেট',
    economyRate: 'ইকনমি ৰেট',
    highestScore: 'সৰ্বোচ্চ স্ক’ৰ',
    bestBowling: 'শ্ৰেষ্ঠ বলিং',
    mvpLeaderboard: 'প্ৰতিযোগিতাৰ শ্ৰেষ্ঠ খেলুৱৈ আৰু বঁটা',
    requiredFieldError: 'অনুগ্ৰহ কৰি জমা দিয়াৰ আগতে সকলো প্ৰয়োজনীয় ঘৰ পূৰণ কৰক।',
    duplicatePlayerWarning: 'এই প্ৰতিযোগিতা তালিকাত একে নামৰ খেলুৱৈ থকা দেখা গৈছে।',
    ocrUnavailableWarning: 'PDF-ত টেক্সট স্তৰ পোৱা নগ’ল। স্কেন কৰা ছবি PDF-ৰ বাবে বিনামূলীয়া স্থানীয় OCR উপলব্ধ নহয়; অনুগ্ৰহ কৰি টেক্সট PDF বা CSV আপলোড কৰক।',
  },
};

export function getTranslation(lang: SupportedLanguage): TranslationDictionary {
  return TRANSLATIONS[lang] ?? TRANSLATIONS.en;
}
