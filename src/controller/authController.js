const { UserModel } = require("../models/User");
const { UserRoleModel } = require("../models/userRole");
const { ScholarProfileModel } = require("../models/scholarProfile");
const { hashPassword, verifyPassword } = require("../utils/passwordHasher");
const { userResponse, scholarProfileResponse } = require('../utils/userResponses');
const { logError } = require('../utils/safeLogging');

const { passwordErrors: validatePassword, normalizeEmail, passwordInput } = require('../utils/authSecurity');

const userRegister = async (req,res) => {
 try {
  const {fname,lname,password}=req.body,email=await normalizeEmail(req.body.email);
  if(!email||validatePassword(password).length)return res.status(400).json({message:'Valid account information is required'});
  if(req.body.isScholar||req.body.scholarData)return res.status(400).json({message:'Apply through the Scholar application after registration'});
  if(req.body.ageEligible16!==true)return res.status(400).json({message:'Registration is available to individuals aged 16 and above',code:'AGE_ELIGIBILITY_REQUIRED'});
  const admission=require('../legal/admission').createAdmission();admission.entity('ACCOUNT');
  const legal=require('../legal/service');legal.packet(req.body.legalAcceptance);legal.uuid(req.body.operationId);
  const hashed=await hashPassword(password),lifecycle=require('../services/authLifecycle');
  const result=await lifecycle.transaction(async db=>{
   const [[existing]]=await db.query('SELECT id FROM users WHERE email=? FOR UPDATE',[email]);
   if(existing)throw Object.assign(Error('Account already exists'),{status:409});
   const [created]=await db.query('INSERT INTO users(fname,lname,email,password,isScholar) VALUES(?,?,?,?,0)',[fname,lname,email,hashed]);
   await db.query('INSERT INTO user_roles(user_id,role_id) VALUES(?,2)',[created.insertId]);
   await db.query('INSERT INTO legal_registration_assertions(user_id,eligible_16_plus,recorded_at) VALUES(?,1,UTC_TIMESTAMP(3))',[created.insertId]);
   await admission.record(db,{userId:created.insertId,documentId:'learner',context:'registration',operationId:req.body.operationId,acceptance:req.body.legalAcceptance,market:'ACCOUNT',target:'account-rules:2,6'});
   const [[user]]=await db.query('SELECT * FROM users WHERE id=?',[created.insertId]);
   return{user:userResponse(user),...await lifecycle.session(db,user,['Learner'])};
  });res.status(201).json({message:'User registered successfully',...result});
 }catch(error){logError('Registration failed',error);res.status(error.status||503).json({message:error.status?error.message:'Unable to register',code:error.code||'REGISTRATION_UNAVAILABLE'});}
};

const login = async (req, res) => {
    try {
        const email=await normalizeEmail(req.body.email),password=req.body.password;
        if(!email||!passwordInput(password))return res.status(401).json({message:'Invalid email or password'});
        const result=await require('../services/authLifecycle').passwordLogin(email,password);
        return res.status(result.status).json(result.body);
    } catch(error) {
        logError('Login failed',error);
        return res.status(503).json({message:'Unable to sign in. Please try again.'});
    }
};

// Apply to become a scholar (for existing users)
const becomeScholar = async (req, res) => {
    if (req.uploadState) req.uploadState.processing = true;
    try {
        const userId = req.user.id; // From auth middleware
        const { degree, year, universityId, countryId } = req.body;
        if (!Number.isInteger(Number(year)) || Number(year) < 2024 || Number(year) > 2035) return res.status(400).json({message:'Choose a graduation year between 2024 and 2035.'});
        const db = require('../config/db').pool;
        const { resolveUniversity, universityLabel } = require('../utils/academicContext');
        let selected;
        if (universityId) {
            const [[row]] = await db.query('SELECT * FROM universities WHERE id = ? AND country_id = ?', [universityId, countryId]);
            selected = row;
        } else {
            selected = await resolveUniversity(db, req.body.university || '');
        }
        if (!selected) return res.status(400).json({ message: 'Choose a valid university and country' });
        const [[programme]] = await db.query('SELECT id FROM subjects WHERE university_id = ? AND degree_programmes = ? LIMIT 1', [selected.id, degree || '']);
        if (!programme) return res.status(400).json({ message: 'Choose a programme at your selected university' });
        const university = universityLabel(selected);

        if (!university || !degree || !year) {
            return res.status(400).json({ message: "All fields are required" });
        }

        // Check if user already has a scholar profile
        const [existing] = await ScholarProfileModel.findByUserId(userId);
        if (existing.length > 0) {
            return res.status(400).json({ message: "You have already applied to become a scholar" });
        }

        // Handle task card file upload
        let taskCardUrl = null;
        if (req.file) {
            taskCardUrl = require('../middleware/uploadSecurity').storedReference('taskCard', req.file.filename);
        }

        // Make document reference, application and role persistence atomic.
        const connection = await db.getConnection();
        let committing = false;
        try {
            await connection.beginTransaction();
            const [[user]] = await connection.query('SELECT id FROM users WHERE id=? FOR UPDATE', [userId]);
            if (!user) throw new Error('Applicant no longer exists');
            const [duplicates] = await connection.query('SELECT id FROM scholar_profile WHERE user_id=?', [userId]);
            if (duplicates.length) { await connection.rollback(); return res.status(400).json({message:'You have already applied to become a scholar'}); }
            await connection.query('INSERT INTO scholar_profile (user_id, university, degree, year, task_card_url) VALUES (?, ?, ?, ?, ?)', [userId, university, degree, parseInt(year), taskCardUrl]);
            const [[country]]=await connection.query('SELECT code FROM countries WHERE id=?',[selected.country_id]);
            await require('../legal/admission').createAdmission().record(connection,{userId,documentId:'scholar',context:'application',operationId:req.body.operationId,acceptance:req.body.legalAcceptance,market:country?.code,target:'scholar-application'});
            await require('../legal/confirmations').acceptance(connection,userId,'application',req.body.operationId);
            await connection.query('UPDATE users SET isScholar = 1 WHERE id = ?', [userId]);
            await connection.query('INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, 3]);
            committing = true;
            await connection.commit();
            if (req.file) req.uploadState?.retained.add(req.file.path);
        } catch (error) {
            if (committing && req.file) req.uploadState?.retained.add(req.file.path);
            await connection.rollback(); throw error;
        }
        finally { connection.release(); }

        res.status(201).json({
            message: "Scholar application submitted successfully. Awaiting admin approval."
        });

    } catch (error) {
        logError('Error submitting scholar application:', error);
        res.status(500).json({ 
            message: 'Server error submitting application'
        });
    } finally {
        if (req.uploadState) await req.uploadState.finish();
    }
};

// Rotation and revocation use the existing live account credential.
const refreshAccessToken = async (req,res) => {
    try {
        const result=await require('../services/authLifecycle').refresh(req.body.refreshToken);
        return res.status(result.status).json(result.body);
    } catch(error) { logError('Refresh failed',error);return res.status(503).json({message:'Unable to refresh session'}); }
};
const logout = async (req,res) => {
    try {
        const lifecycle=require('../services/authLifecycle');
        const result=await lifecycle.lockedSession(req.user,async(db,user)=>{
            await lifecycle.revoke(db,user);
            return{status:200,body:{message:'Logged out successfully'}};
        });
        return res.status(result.status).json(result.body);
    } catch(error) { logError('Logout failed',error);return res.status(503).json({message:'Unable to revoke session. Please try again.'}); }
};

module.exports = { userRegister, login, becomeScholar, refreshAccessToken, logout };
