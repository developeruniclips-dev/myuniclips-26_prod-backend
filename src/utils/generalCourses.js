const {readQuery}=require('./readCapacity');
const hamkLanguages = require('../config/hamkProgrammeLanguages.json');
const { universityLabel } = require('./academicContext');

const GENERAL_COURSE_THRESHOLD = 4;
const normalizeCourseName = value => String(value ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();
// A shared relationship in a new catalogue requires an explicit verified source
// identity. Versions, translated views and modes count once per undergraduate
// identity. Existing HAMK/FUNAAB title grouping is preserved.
const groupKey = subject => JSON.stringify([Number(subject.university_id),
    Number(subject.catalogue_context)===1 ? (subject.catalogue_shared_identity ? ['verified',subject.catalogue_shared_identity] : ['subject',Number(subject.id)]) : normalizeCourseName(subject.name)]);

function programmeLanguage(subject) {
    if (subject.university_short_name === 'HAMK' && subject.university_name === 'Häme University of Applied Sciences') {
        return hamkLanguages[subject.degree_programmes] || null;
    }
    if (subject.university_short_name === 'FUNAAB') return 'en';
    return null;
}

// Academic grouping only. Never use a group key as an offering/purchase identity.
function buildGeneralCourseIndex(subjects) {
    const groups = new Map();
    for (const subject of subjects) {
        if (!subject.university_id || !normalizeCourseName(subject.name) || !subject.degree_programmes?.trim()) continue;
        const key = groupKey(subject);
        if (!groups.has(key)) groups.set(key, {identities:new Set(),labels:new Set()});
        const group=groups.get(key);
        group.identities.add(Number(subject.catalogue_context)===1 ? (subject.catalogue_programme_identity || 'unverified-subject:'+subject.id) : subject.degree_programmes);
        group.labels.add(subject.degree_programmes);
    }
    const index = new Map();
    for (const subject of subjects) {
        const group = groups.get(groupKey(subject)) || {identities:new Set(),labels:new Set()};
        const programmes=group.labels;
        const general = group.identities.size >= GENERAL_COURSE_THRESHOLD;
        const language = programmeLanguage(subject);
        index.set(Number(subject.id), {
            university_id: subject.university_id,
            university_label: subject.university_name ? universityLabel({ name: subject.university_name, short_name: subject.university_short_name }) : null,
            degree_programme: subject.degree_programmes,
            is_general_university_course: general,
            distinct_programme_count: group.identities.size,
            programme_language: language,
            course_category_label: general ? (language === 'fi' ? 'Yleinen korkeakoulukurssi' : 'General University Course') : subject.degree_programmes,
            applicable_programmes: general ? [...programmes].sort() : [subject.degree_programmes].filter(Boolean)
        });
    }
    return index;
}

async function annotateCourses(db, offerings) {
    const ids = [...new Set(offerings.map(row => Number(row.subject_id)).filter(id => Number.isInteger(id) && id > 0))];
    if (!ids.length) return offerings;
    // Fetch the response's subjects first. A large imported institution must not
    // require loading its entire catalogue merely to annotate one course card.
    const [subjects] = await readQuery(db,`SELECT s.id, s.name, s.degree_programmes, s.university_id,
        u.name AS university_name, u.short_name AS university_short_name,
        EXISTS(SELECT 1 FROM academic_catalogue_programmes ap WHERE ap.university_id=s.university_id) AS catalogue_context,
        ac.shared_key AS catalogue_shared_identity,ap.undergraduate_key AS catalogue_programme_identity
        FROM subjects s JOIN universities u ON u.id = s.university_id
        LEFT JOIN academic_catalogue_courses ac ON ac.subject_id=s.id
        LEFT JOIN academic_catalogue_programmes ap ON ap.id=ac.programme_id
        WHERE s.id IN (?)`, [ids]);
    const legacy=subjects.filter(s=>Number(s.catalogue_context)!==1);
    let peers=[];
    if(legacy.length){
        [peers]=await readQuery(db,`SELECT s.id,s.name,s.degree_programmes,s.university_id,
            u.name AS university_name,u.short_name AS university_short_name
            FROM subjects s JOIN universities u ON u.id=s.university_id
            WHERE s.university_id IN (?)
            AND NOT EXISTS(SELECT 1 FROM academic_catalogue_programmes ap WHERE ap.university_id=s.university_id)
            LIMIT 10001`,[[...new Set(legacy.map(s=>s.university_id))]]);
        if(peers.length>10000)throw Object.assign(new Error("Academic catalogue is temporarily unavailable"),{status:503});
    }
    const shared=[...new Set(subjects.map(s=>s.catalogue_shared_identity).filter(Boolean))];
    let sharedPeers=[];
    if(shared.length){
        [sharedPeers]=await readQuery(db,`SELECT s.id,s.name,s.degree_programmes,s.university_id,
            u.name AS university_name,u.short_name AS university_short_name,1 AS catalogue_context,
            ac.shared_key AS catalogue_shared_identity,ap.undergraduate_key AS catalogue_programme_identity
            FROM academic_catalogue_courses ac JOIN subjects s ON s.id=ac.subject_id
            JOIN academic_catalogue_programmes ap ON ap.id=ac.programme_id
            JOIN universities u ON u.id=s.university_id WHERE ac.shared_key IN (?) LIMIT 10001`,[shared]);
        if(sharedPeers.length>10000)throw Object.assign(new Error("Academic catalogue is temporarily unavailable"),{status:503});
    }
    const index = buildGeneralCourseIndex([...peers,...sharedPeers,...subjects]);
    return require('../services/coursePayments/routing').attachPayments(db,offerings.map(row => ({ ...row, ...index.get(Number(row.subject_id)) })));
}

function catalogueSummary(subjects) {
    const index = buildGeneralCourseIndex(subjects);
    return [...new Set(subjects.map(s => Number(s.university_id)))].sort((a, b) => a - b).map(universityId => {
        const rows = subjects.filter(s => Number(s.university_id) === universityId);
        return { universityId, entries: rows.length, programmes: new Set(rows.map(s => s.degree_programmes)).size,
            generalNames: new Set(rows.filter(s => index.get(Number(s.id)).is_general_university_course).map(groupKey)).size };
    });
}

module.exports = { GENERAL_COURSE_THRESHOLD, normalizeCourseName, programmeLanguage, buildGeneralCourseIndex, annotateCourses, catalogueSummary };
