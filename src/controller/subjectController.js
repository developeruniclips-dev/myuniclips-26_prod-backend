const { SubjectModel } = require('../models/subject');

//get all subjects
const getAllSubjects = async(req, res) => {
    try {
        if(req.query.limit!==undefined){
            const {pool}=require('../config/db');
            return res.json(await require('../services/academicCatalogue/queries').subjectPage(pool,req.query));
        }
        const [rows] = await SubjectModel.findAll();
        res.status(201).json(rows);
    } catch (error) {
        if(error.code==='READ_RESULTS_UNAVAILABLE')return res.status(409).json({message:'Load the catalogue in pages using limit and before, or select a university and programme.',code:'CATALOGUE_PAGINATION_REQUIRED'});
        if(error.status===400)return res.status(400).json({message:error.message});
        require('../utils/safeLogging').logError("Error fetching subjects:", error);
        res.status(500).json({message: "Internal server error" });
    }
};

//get one subject
const getOneSubject = async(req, res) => {
    try {
        const id = Number(req.params.id);
        if(!id) {
            return res.status(404).json({message: "Subject ID not found"});
        }
        const [row] = await SubjectModel.findById(id);
        res.status(201).json(row);
    } catch (error) {
        require('../utils/safeLogging').logError("Error fetching subjects: ", error);
        res.status(500).json({message: "Internal server error" });
    }
};

//create subject
const createSubject = async(req, res) => {
    try {
        const { name, description} = req.body;

        const [result] = await SubjectModel.create(name, description);
        const newSubjectId = result.insertId;
        const [row] = await SubjectModel.findById(newSubjectId);

        res.status(201).json({
            message: "Subject created successfully",
            subject: row[0]
        });
    } catch (error) {
        require('../utils/safeLogging').logError("Error creating subject: ", error);
        res.status(500).json({message: "Internal server error" });
    }
};

// Get distinct programs (degree programs)
const getAllPrograms = async (req, res) => {
    try {
        const { pool } = require('../config/db');
        const [rows] = await require('../services/academicCatalogue/queries').programmesWithCounts(pool);
        res.json(rows);
    } catch (error) {
        require('../utils/safeLogging').logError("Error fetching programs:", error);
        res.status(500).json({ message: "Server error fetching programs" });
    }
};

// Get subjects by program
const getSubjectsByProgram = async (req, res) => {
    try {
        const { program } = req.params;
        const { pool } = require('../config/db');
        if(req.query.limit!==undefined)return res.json(await require('../services/academicCatalogue/queries').subjectPage(pool,{...req.query,programme:program}));
        const [rows] = await require('../utils/readCapacity').readBounded(pool,
            'SELECT * FROM subjects WHERE degree_programmes = ? ORDER BY name',
            [program]
        );
        res.json(rows);
    } catch (error) {
        require('../utils/safeLogging').logError("Error fetching subjects by program:", error);
        if(error.code==='READ_RESULTS_UNAVAILABLE')return res.status(409).json({message:'Load the programme catalogue in pages using limit and before.',code:'CATALOGUE_PAGINATION_REQUIRED'});
        if(error.status===400)return res.status(400).json({message:error.message});
        res.status(500).json({ message: "Server error fetching subjects" });
    }
};

// Admin: Update bundle price for a subject
const updateBundlePrice = async (req, res) => {
    try {
        const { id } = req.params;
        const { bundlePrice } = req.body;

        if (!id) {
            return res.status(400).json({ message: "Subject ID is required" });
        }

        if (bundlePrice === undefined || bundlePrice < 0) {
            return res.status(400).json({ message: "Valid bundle price is required (must be >= 0)" });
        }

        // Check if subject exists
        const [existing] = await SubjectModel.findById(id);
        if (existing.length === 0) {
            return res.status(404).json({ message: "Subject not found" });
        }

        await SubjectModel.updateBundlePrice(id, bundlePrice);

        res.json({ 
            message: "Bundle price updated successfully",
            subjectId: id,
            newPrice: bundlePrice,
            updatedAt: new Date().toISOString()
        });
    } catch (error) {
        require('../utils/safeLogging').logError("Error updating bundle price:", error);
        res.status(500).json({ message: "Server error updating bundle price" });
    }
};

// Get subject bundle price
const getSubjectBundlePrice = async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await SubjectModel.findByIdWithPrice(id);
        
        if (rows.length === 0) {
            return res.status(404).json({ message: "Subject not found" });
        }

        res.json({
            subjectId: rows[0].id,
            name: rows[0].name,
            bundlePrice: rows[0].bundle_price || 6.00,
            priceUpdatedAt: rows[0].bundle_price_updated_at || null
        });
    } catch (error) {
        require('../utils/safeLogging').logError("Error fetching bundle price:", error);
        res.status(500).json({ message: "Server error" });
    }
};

module.exports = { 
    getAllSubjects, 
    getOneSubject, 
    createSubject, 
    getAllPrograms, 
    getSubjectsByProgram,
    updateBundlePrice,
    getSubjectBundlePrice
};
