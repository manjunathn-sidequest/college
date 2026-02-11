const express = require('express');
const mysql = require('mysql2');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');

// Configure Storage for PDF Uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, 'uploads/'); // Files will be saved in 'backend/uploads'
    },
    filename: (req, file, cb) => {
        // Naming: studentID_assignmentID_date.pdf
        cb(null, Date.now() + '-' + file.originalname);
    }
});
const upload = multer({ storage: storage });

const app = express();
app.use(cors());
app.use(bodyParser.json());

// Serve Frontend Files
app.use(express.static(path.join(__dirname, '../frontend')));

// Database Connection
const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'sms_db'
});

db.connect(err => {
    if (err) console.error('DB Connection Error:', err);
    else console.log('Connected to MySQL DB');
});

// --- NEW COURSE ROUTES ---

// 1. Get All Courses (For Signup & Admin)
app.get('/api/courses', (req, res) => {
    db.query('SELECT * FROM courses', (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

// 2. Add Course (Admin Only)
app.post('/api/courses', (req, res) => {
    const { courseName } = req.body;
    db.query('INSERT INTO courses (course_name) VALUES (?)', [courseName], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Course added', id: result.insertId });
    });
});

// 3. Delete Course (Admin Only)
app.delete('/api/courses/:id', (req, res) => {
    const id = req.params.id;
    db.query('DELETE FROM courses WHERE id = ?', [id], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Course deleted' });
    });
});


// --- EXISTING ROUTES (Unchanged) ---

app.post('/api/signup', (req, res) => {
    const { name, email, course, password } = req.body;
    const sql = 'INSERT INTO students (name, email, course, password) VALUES (?, ?, ?, ?)';
    db.query(sql, [name, email, course, password], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'User registered', studentId: result.insertId });
    });
});

app.post('/api/marks', (req, res) => {
    const { studentId, marks } = req.body;
    const sql = 'INSERT INTO marks (student_id, sem1, sem2, sem3, sem4, sem5) VALUES (?, ?, ?, ?, ?, ?)';
    db.query(sql, [studentId, ...marks], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Marks saved' });
    });
});

app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    if (email === 'Admin' && password === 'admin123') return res.json({ role: 'admin' });

    const sql = 'SELECT * FROM students WHERE email = ? AND password = ?';
    db.query(sql, [email, password], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (results.length > 0) res.json({ role: 'student', student: results[0] });
        else res.status(401).json({ message: 'Invalid credentials' });
    });
});

app.get('/api/student/:id', (req, res) => {
    const studentId = req.params.id;
    const marksSql = 'SELECT * FROM marks WHERE student_id = ?';
    const avgSql = 'SELECT AVG((sem1+sem2+sem3+sem4+sem5)/5) as overall_avg FROM marks';

    db.query(marksSql, [studentId], (err, marksResult) => {
        if (err) return res.status(500).json({ error: err.message });
        db.query(avgSql, (err, avgResult) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ marks: marksResult[0], classAverage: avgResult[0].overall_avg || 0 });
        });
    });
});

app.get('/api/admin/students', (req, res) => {
    // Added 's.attendance' to the SELECT list
    const sql = `SELECT s.id, s.name, s.course, s.attendance, m.sem1, m.sem2, m.sem3, m.sem4, m.sem5 
                 FROM students s 
                 LEFT JOIN marks m ON s.id = m.student_id`;
    db.query(sql, (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

app.delete('/api/admin/student/:id', (req, res) => {
    const id = req.params.id;
    const sql = 'DELETE FROM students WHERE id = ?';
    db.query(sql, [id], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Student deleted' });
    });
});
// --- NEW: Update Attendance (Admin Only) ---
app.put('/api/admin/attendance/:id', (req, res) => {
    const id = req.params.id;
    const { attendance } = req.body;
    const sql = 'UPDATE students SET attendance = ? WHERE id = ?';
    
    db.query(sql, [attendance, id], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Attendance updated' });
    });
});

// --- NEW: Get Single Student Info (For Dashboard Attendance) ---
app.get('/api/student-info/:id', (req, res) => {
    const id = req.params.id;
    const sql = 'SELECT attendance FROM students WHERE id = ?';
    
    db.query(sql, [id], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results[0]); 
    });
});

// Serve index.html for root
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/index.html'));
});
// 1. Admin: Post a new Assignment
app.post('/api/assignments', (req, res) => {
    const { title, description } = req.body;
    db.query('INSERT INTO assignments (title, description) VALUES (?, ?)', 
        [title, description], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Assignment Posted' });
    });
});

// 2. Student: Get All Assignments & Their Status
app.get('/api/student/assignments/:studentId', (req, res) => {
    const studentId = req.params.studentId;
    // This query fetches all assignments and checks if THIS student has submitted them
    const sql = `
        SELECT a.id, a.title, a.description, s.status, s.file_path 
        FROM assignments a
        LEFT JOIN submissions s ON a.id = s.assignment_id AND s.student_id = ?
        ORDER BY a.created_at DESC`;
        
    db.query(sql, [studentId], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

// 3. Student: Upload Assignment (PDF)
app.post('/api/submissions', upload.single('pdfFile'), (req, res) => {
    const { studentId, assignmentId } = req.body;
    const filePath = req.file.path;

    const sql = 'INSERT INTO submissions (student_id, assignment_id, file_path, status) VALUES (?, ?, ?, "Submitted")';
    db.query(sql, [studentId, assignmentId, filePath], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Upload Successful' });
    });
});

// 4. Admin: Get Pending Submissions
app.get('/api/admin/submissions', (req, res) => {
    const sql = `
        SELECT s.id, st.name as student_name, a.title as assignment_title, s.status 
        FROM submissions s
        JOIN students st ON s.student_id = st.id
        JOIN assignments a ON s.assignment_id = a.id
        ORDER BY s.submitted_at DESC`;
    db.query(sql, (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});

// 5. Admin: Verify Submission
app.put('/api/admin/verify/:submissionId', (req, res) => {
    db.query('UPDATE submissions SET status = "Verified" WHERE id = ?', 
        [req.params.submissionId], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Verified' });
    });
});

app.listen(3000, () => {
    console.log('Server running at http://localhost:3000');
});