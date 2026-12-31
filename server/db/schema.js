const { db } = require('./database');

function initializeSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expired INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);

    CREATE TABLE IF NOT EXISTS roles (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      home_route TEXT DEFAULT 'dashboard'
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      building TEXT,
      hod_user_id INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role_code TEXT NOT NULL REFERENCES roles(code),
      full_name TEXT NOT NULL,
      phone TEXT,
      photo_url TEXT,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      is_active INTEGER DEFAULT 1,
      must_change_password INTEGER DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_code);
    CREATE INDEX IF NOT EXISTS idx_users_dept ON users(department_id);

    CREATE TABLE IF NOT EXISTS login_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      username_attempted TEXT,
      ip_address TEXT,
      user_agent TEXT,
      status TEXT NOT NULL CHECK(status IN ('success','failed','logout','locked')),
      failure_reason TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_login_history_user ON login_history(user_id);

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Password reset requests requiring Super Admin approval before updating password
    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      identifier_used TEXT NOT NULL,
      new_password_hash TEXT NOT NULL,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      review_remarks TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_pw_reset_req_status ON password_reset_requests(status);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_module ON audit_logs(module);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

    CREATE TABLE IF NOT EXISTS academic_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      category TEXT DEFAULT 'general',
      description TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'test',
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS faculty (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      employee_id TEXT UNIQUE NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      designation TEXT NOT NULL DEFAULT 'Assistant Professor',
      qualification TEXT,
      specialization TEXT,
      joining_date TEXT,
      max_weekly_hours INTEGER DEFAULT 18,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','on_leave','inactive')),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_faculty_dept ON faculty(department_id);

    CREATE TABLE IF NOT EXISTS sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      academic_year TEXT NOT NULL,
      year INTEGER NOT NULL CHECK(year BETWEEN 1 AND 5),
      semester INTEGER NOT NULL CHECK(semester BETWEEN 1 AND 10),
      section_name TEXT NOT NULL,
      advisor_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      strength INTEGER DEFAULT 60,
      UNIQUE(department_id, academic_year, semester, section_name)
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      register_number TEXT UNIQUE NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
      academic_year TEXT NOT NULL,
      year INTEGER NOT NULL CHECK(year BETWEEN 1 AND 5),
      semester INTEGER NOT NULL CHECK(semester BETWEEN 1 AND 10),
      dob TEXT,
      gender TEXT,
      blood_group TEXT,
      address TEXT,
      parent_name TEXT,
      parent_phone TEXT,
      parent_email TEXT,
      emergency_contact TEXT,
      mentor_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      cgpa REAL DEFAULT 0.0,
      arrears_count INTEGER DEFAULT 0,
      admission_date TEXT,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','inactive','graduated','suspended')),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_students_dept ON students(department_id);
    CREATE INDEX IF NOT EXISTS idx_students_section ON students(section_id);
    CREATE INDEX IF NOT EXISTS idx_students_sem ON students(semester);

    CREATE TABLE IF NOT EXISTS student_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      record_type TEXT NOT NULL CHECK(record_type IN ('achievement','certification','document','academic_history','activity')),
      title TEXT NOT NULL,
      description TEXT,
      issuer_or_org TEXT,
      record_date TEXT,
      file_path TEXT,
      metadata_json TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS faculty_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
      record_type TEXT NOT NULL CHECK(record_type IN ('achievement','publication','activity')),
      title TEXT NOT NULL,
      description TEXT,
      record_date TEXT,
      file_path TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS faculty_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present','absent','leave','od','half_day')),
      check_in TEXT,
      check_out TEXT,
      remarks TEXT,
      marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(faculty_id, date)
    );

    CREATE TABLE IF NOT EXISTS faculty_leaves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      remarks TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      semester INTEGER NOT NULL,
      subject_type TEXT NOT NULL DEFAULT 'theory' CHECK(subject_type IN ('theory','lab','elective')),
      credits INTEGER DEFAULT 3,
      weekly_hours INTEGER DEFAULT 4,
      requires_lab INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_subjects_dept_sem ON subjects(department_id, semester);

    CREATE TABLE IF NOT EXISTS subject_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      academic_year TEXT NOT NULL,
      semester INTEGER NOT NULL,
      UNIQUE(subject_id, section_id, academic_year)
    );

    CREATE TABLE IF NOT EXISTS student_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      academic_year TEXT NOT NULL,
      semester INTEGER NOT NULL,
      UNIQUE(student_id, subject_id, academic_year)
    );

    CREATE TABLE IF NOT EXISTS classrooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT UNIQUE NOT NULL,
      building TEXT NOT NULL,
      floor INTEGER NOT NULL DEFAULT 1,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      room_type TEXT NOT NULL DEFAULT 'classroom' CHECK(room_type IN ('classroom','lab','seminar_hall','auditorium')),
      capacity INTEGER NOT NULL DEFAULT 60,
      has_projector INTEGER DEFAULT 1,
      has_smart_board INTEGER DEFAULT 0,
      has_ac INTEGER DEFAULT 0,
      has_computers INTEGER DEFAULT 0,
      equipment_notes TEXT,
      maintenance_status TEXT DEFAULT 'operational' CHECK(maintenance_status IN ('operational','maintenance')),
      sensor_id TEXT UNIQUE,
      sensor_occupied INTEGER,
      sensor_updated_at TEXT,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS time_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hour_number INTEGER UNIQUE NOT NULL,
      label TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      is_break INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS timetables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      section_id INTEGER NOT NULL REFERENCES sections(id),
      academic_year TEXT NOT NULL,
      semester INTEGER NOT NULL,
      day_of_week TEXT NOT NULL CHECK(day_of_week IN ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')),
      hour_number INTEGER NOT NULL,
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      faculty_id INTEGER NOT NULL REFERENCES faculty(id),
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id),
      status TEXT DEFAULT 'published' CHECK(status IN ('draft','published')),
      version INTEGER DEFAULT 1,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tt_section ON timetables(section_id, day_of_week, hour_number);
    CREATE INDEX IF NOT EXISTS idx_tt_faculty ON timetables(faculty_id, day_of_week, hour_number);
    CREATE INDEX IF NOT EXISTS idx_tt_room ON timetables(classroom_id, day_of_week, hour_number);

    CREATE TABLE IF NOT EXISTS classroom_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id),
      booked_by_user_id INTEGER NOT NULL REFERENCES users(id),
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      booking_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      purpose TEXT NOT NULL,
      expected_attendees INTEGER DEFAULT 30,
      required_projector INTEGER DEFAULT 0,
      required_smart_board INTEGER DEFAULT 0,
      required_lab INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      approved_at TEXT,
      remarks TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_bookings_room_date ON classroom_bookings(classroom_id, booking_date);

    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_code TEXT UNIQUE NOT NULL,
      timetable_id INTEGER REFERENCES timetables(id) ON DELETE SET NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      section_id INTEGER NOT NULL REFERENCES sections(id),
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      faculty_id INTEGER NOT NULL REFERENCES faculty(id),
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id),
      session_date TEXT NOT NULL,
      hour_number INTEGER NOT NULL,
      active_token_hash TEXT,
      token_expires_at TEXT,
      join_pin_hash TEXT,
      pin_display_code TEXT,
      qr_expiry_seconds INTEGER DEFAULT 30,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','closed','cancelled')),
      started_at TEXT DEFAULT (datetime('now')),
      ended_at TEXT,
      closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_att_sessions_status ON attendance_sessions(status);
    CREATE INDEX IF NOT EXISTS idx_att_sessions_faculty ON attendance_sessions(faculty_id, session_date);
    CREATE INDEX IF NOT EXISTS idx_att_sessions_room ON attendance_sessions(classroom_id, status);

    CREATE TABLE IF NOT EXISTS attendance_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      method TEXT NOT NULL CHECK(method IN ('qr','live_list')),
      verification_result TEXT NOT NULL,
      verification_details TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      requested_at TEXT DEFAULT (datetime('now')),
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      review_note TEXT,
      UNIQUE(session_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_att_req_session ON attendance_requests(session_id, status);

    CREATE TABLE IF NOT EXISTS attendance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      section_id INTEGER NOT NULL REFERENCES sections(id),
      session_date TEXT NOT NULL,
      hour_number INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present','absent','od','excused')),
      marked_from_request_id INTEGER REFERENCES attendance_requests(id) ON DELETE SET NULL,
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      approved_at TEXT DEFAULT (datetime('now')),
      is_corrected INTEGER DEFAULT 0,
      correction_reason TEXT,
      UNIQUE(session_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_att_rec_student ON attendance_records(student_id, session_date);
    CREATE INDEX IF NOT EXISTS idx_att_rec_subject ON attendance_records(subject_id, session_date);

    CREATE TABLE IF NOT EXISTS attendance_corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendance_record_id INTEGER NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
      session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      reason TEXT NOT NULL,
      requested_by INTEGER NOT NULL REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      created_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      category TEXT DEFAULT 'Technical',
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      venue_classroom_id INTEGER REFERENCES classrooms(id) ON DELETE SET NULL,
      venue_text TEXT,
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_participants INTEGER DEFAULT 200,
      registration_deadline TEXT,
      organizer_user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT DEFAULT 'pending_approval' CHECK(status IN ('draft','pending_approval','approved','ongoing','completed','cancelled')),
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS event_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
      checkin_token_hash TEXT,
      checked_in INTEGER DEFAULT 0,
      checked_in_at TEXT,
      certificate_code TEXT,
      feedback_rating INTEGER,
      feedback_comment TEXT,
      registered_at TEXT DEFAULT (datetime('now')),
      UNIQUE(event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      complaint_code TEXT UNIQUE NOT NULL,
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      location TEXT,
      priority TEXT DEFAULT 'medium' CHECK(priority IN ('low','medium','high','critical')),
      attachment_path TEXT,
      status TEXT DEFAULT 'Submitted' CHECK(status IN ('Submitted','Under Review','Assigned','In Progress','Resolved','Closed','Rejected')),
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      escalation_level INTEGER DEFAULT 0,
      resolution_notes TEXT,
      feedback_rating INTEGER,
      feedback_comment TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);

    CREATE TABLE IF NOT EXISTS complaint_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      changed_by INTEGER NOT NULL REFERENCES users(id),
      note TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS digital_ids (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_number TEXT UNIQUE NOT NULL,
      id_type TEXT NOT NULL CHECK(id_type IN ('student','faculty','staff')),
      token_hash TEXT UNIQUE NOT NULL,
      public_code TEXT UNIQUE NOT NULL,
      issued_date TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS buses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_number TEXT UNIQUE NOT NULL,
      registration_no TEXT UNIQUE NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 50,
      driver_name TEXT NOT NULL,
      driver_phone TEXT NOT NULL,
      route_name TEXT NOT NULL,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','maintenance','inactive')),
      last_lat REAL,
      last_lng REAL,
      last_speed REAL DEFAULT 0,
      is_simulated INTEGER DEFAULT 1,
      last_location_at TEXT,
      maintenance_due_date TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS bus_stops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_id INTEGER NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
      stop_name TEXT NOT NULL,
      stop_order INTEGER NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      scheduled_time TEXT
    );

    CREATE TABLE IF NOT EXISTS bus_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_id INTEGER NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      stop_id INTEGER REFERENCES bus_stops(id) ON DELETE SET NULL,
      academic_year TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      UNIQUE(student_id, academic_year)
    );

    CREATE TABLE IF NOT EXISTS bus_maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_id INTEGER NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
      maintenance_date TEXT NOT NULL,
      description TEXT NOT NULL,
      cost REAL DEFAULT 0,
      status TEXT DEFAULT 'completed',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bus_location_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_id INTEGER NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      speed REAL DEFAULT 0,
      is_simulated INTEGER DEFAULT 1,
      deviation_alert INTEGER DEFAULT 0,
      recorded_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      exam_type TEXT NOT NULL CHECK(exam_type IN ('internal1','internal2','model','semester','practical')),
      academic_year TEXT NOT NULL,
      semester INTEGER NOT NULL,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT DEFAULT 'scheduled' CHECK(status IN ('scheduled','ongoing','completed','published')),
      published INTEGER DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exam_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      exam_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_marks INTEGER DEFAULT 100,
      pass_marks INTEGER DEFAULT 50,
      UNIQUE(exam_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS exam_seating (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_schedule_id INTEGER NOT NULL REFERENCES exam_schedules(id) ON DELETE CASCADE,
      classroom_id INTEGER NOT NULL REFERENCES classrooms(id),
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      seat_number TEXT NOT NULL,
      invigilator_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      UNIQUE(exam_schedule_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS exam_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      internal_marks REAL DEFAULT 0,
      external_marks REAL DEFAULT 0,
      total_marks REAL DEFAULT 0,
      max_marks REAL DEFAULT 100,
      grade TEXT,
      is_pass INTEGER DEFAULT 1,
      is_arrear INTEGER DEFAULT 0,
      remarks TEXT,
      entered_by INTEGER REFERENCES users(id),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(exam_id, subject_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      industry TEXT,
      website TEXT,
      contact_name TEXT,
      contact_email TEXT,
      contact_phone TEXT,
      location TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS placement_drives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      drive_type TEXT NOT NULL DEFAULT 'job' CHECK(drive_type IN ('job','internship')),
      package_lpa TEXT,
      stipend TEXT,
      min_cgpa REAL DEFAULT 0,
      max_arrears INTEGER DEFAULT 0,
      eligible_departments TEXT,
      required_skills TEXT,
      description TEXT,
      drive_date TEXT,
      deadline TEXT,
      status TEXT DEFAULT 'open' CHECK(status IN ('open','closed','completed')),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS placement_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      drive_id INTEGER NOT NULL REFERENCES placement_drives(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      resume_path TEXT,
      skills_list TEXT,
      skill_match_score INTEGER DEFAULT 0,
      missing_skills TEXT,
      aptitude_score REAL,
      interview_date TEXT,
      interview_status TEXT,
      result_status TEXT DEFAULT 'applied' CHECK(result_status IN ('applied','eligible','shortlisted','aptitude_passed','interview_scheduled','selected','rejected','ineligible')),
      notes TEXT,
      applied_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(drive_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS laboratories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lab_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      classroom_id INTEGER REFERENCES classrooms(id) ON DELETE SET NULL,
      incharge_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      capacity INTEGER DEFAULT 40,
      description TEXT,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','maintenance','inactive'))
    );

    CREATE TABLE IF NOT EXISTS lab_equipment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lab_id INTEGER NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
      asset_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT,
      quantity INTEGER DEFAULT 1,
      available_qty INTEGER DEFAULT 1,
      condition_status TEXT DEFAULT 'good' CHECK(condition_status IN ('good','fair','maintenance','damaged','retired')),
      qr_code_value TEXT UNIQUE NOT NULL,
      purchase_date TEXT,
      last_service_date TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS lab_equipment_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_id INTEGER NOT NULL REFERENCES lab_equipment(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      quantity INTEGER DEFAULT 1,
      transaction_type TEXT NOT NULL CHECK(transaction_type IN ('issue','return','maintenance','damage')),
      issued_at TEXT DEFAULT (datetime('now')),
      due_date TEXT,
      returned_at TEXT,
      status TEXT DEFAULT 'active' CHECK(status IN ('active','returned','resolved')),
      remarks TEXT,
      handled_by INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS library_books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      isbn TEXT,
      accession_no TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      publisher TEXT,
      category TEXT NOT NULL,
      edition TEXT,
      total_copies INTEGER DEFAULT 1,
      available_copies INTEGER DEFAULT 1,
      shelf_location TEXT,
      qr_code_value TEXT UNIQUE NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_books_category ON library_books(category);

    CREATE TABLE IF NOT EXISTS library_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      return_date TEXT,
      fine_amount REAL DEFAULT 0,
      fine_paid INTEGER DEFAULT 0,
      status TEXT DEFAULT 'issued' CHECK(status IN ('issued','returned','overdue','lost')),
      issued_by INTEGER REFERENCES users(id),
      returned_to INTEGER REFERENCES users(id),
      remarks TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lib_tx_status ON library_transactions(status);

    CREATE TABLE IF NOT EXISTS visitors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pass_code TEXT UNIQUE NOT NULL,
      visitor_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      organization TEXT,
      id_proof_type TEXT,
      id_proof_number TEXT,
      purpose TEXT NOT NULL,
      host_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      host_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      vehicle_no TEXT,
      qr_token_hash TEXT UNIQUE,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','checked_in','checked_out','rejected')),
      expected_date TEXT,
      entry_time TEXT,
      exit_time TEXT,
      approved_by INTEGER REFERENCES users(id),
      logged_by INTEGER REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT DEFAULT 'info' CHECK(type IN ('info','success','warning','danger')),
      module TEXT DEFAULT 'system',
      link_hash TEXT,
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);

    -- Truly Anonymous Grievance & Anti-Ragging Box (NO user_id, NO student_id, NO ip_address!)
    CREATE TABLE IF NOT EXISTS anonymous_grievances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_code TEXT UNIQUE NOT NULL,
      tracking_pin_hash TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'high' CHECK(severity IN ('low','medium','high','critical')),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      incident_date TEXT,
      location TEXT,
      involved_details TEXT,
      evidence_path TEXT,
      status TEXT NOT NULL DEFAULT 'Submitted' CHECK(status IN ('Submitted','Under Review','Investigating','Action Taken','Resolved','Closed')),
      assigned_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      committee_notes TEXT,
      public_response TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_grievances_status ON anonymous_grievances(status);
    CREATE INDEX IF NOT EXISTS idx_grievances_category ON anonymous_grievances(category);

    CREATE TABLE IF NOT EXISTS grievance_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grievance_id INTEGER NOT NULL REFERENCES anonymous_grievances(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      internal_note TEXT,
      public_message TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Daily Campus News Bulletins (PDF)
    CREATE TABLE IF NOT EXISTS daily_news (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      news_date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Campus Bulletin',
      summary TEXT,
      pdf_filename TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      is_pinned INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','archived')),
      uploaded_by INTEGER NOT NULL REFERENCES users(id),
      view_count INTEGER DEFAULT 0,
      download_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_daily_news_date ON daily_news(news_date DESC);
    CREATE INDEX IF NOT EXISTS idx_daily_news_status ON daily_news(status);

    -- Bonafide, Conduct, Course Completion, TC & On-Duty (OD) Certificate Automation
    CREATE TABLE IF NOT EXISTS certificate_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_code TEXT UNIQUE NOT NULL,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      request_type TEXT NOT NULL CHECK(request_type IN ('Bonafide Certificate','Conduct Certificate','Course Completion Certificate','Transfer Certificate','On-Duty (OD)')),
      purpose TEXT NOT NULL,
      event_or_org TEXT,
      od_from_date TEXT,
      od_to_date TEXT,
      proof_filename TEXT,
      proof_original_name TEXT,
      status TEXT NOT NULL DEFAULT 'Pending HOD' CHECK(status IN ('Pending HOD','Pending Principal','Approved','Rejected')),
      hod_status TEXT NOT NULL DEFAULT 'pending' CHECK(hod_status IN ('pending','approved','rejected')),
      hod_reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      hod_reviewed_at TEXT,
      hod_remarks TEXT,
      principal_status TEXT NOT NULL DEFAULT 'waiting' CHECK(principal_status IN ('waiting','pending','approved','rejected')),
      principal_reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      principal_reviewed_at TEXT,
      principal_remarks TEXT,
      certificate_code TEXT UNIQUE,
      verify_token_hash TEXT,
      od_applied_count INTEGER DEFAULT 0,
      issued_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_cert_req_student ON certificate_requests(student_id);
    CREATE INDEX IF NOT EXISTS idx_cert_req_status ON certificate_requests(status);
    CREATE INDEX IF NOT EXISTS idx_cert_req_dept ON certificate_requests(department_id);
  `);
}

module.exports = { initializeSchema };
