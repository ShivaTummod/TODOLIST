import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { User, Plus, LayoutDashboard, CheckCircle, XCircle, Database } from 'lucide-react';

const API_BASE = 'http://localhost:5000/api';

function App() {
  const [user, setUser] = useState(JSON.parse(localStorage.getItem('todo_user')) || null);
  const [view, setView] = useState(user ? 'dashboard' : 'profile');
  const [tasks, setTasks] = useState([]);
  const [stats, setStats] = useState({});
  const [dbUsers, setDbUsers] = useState([]);
  const [allTasks, setAllTasks] = useState([]);
  const [dbMessage, setDbMessage] = useState('');
  const [emailSending, setEmailSending] = useState(false);

  useEffect(() => {
    if (user && view === 'dashboard') {
      fetchTasks();
    }
  }, [user, view]);

  useEffect(() => {
    if (view === 'data-entry') {
      fetchDataEntryData();
    }
  }, [view]);

  const fetchTasks = async () => {
    try {
      const res = await axios.get(`${API_BASE}/tasks/${user.id}`);
      setTasks(res.data);
      // Fetch stats for each task
      const statsMap = {};
      for (const task of res.data) {
        const sRes = await axios.get(`${API_BASE}/stats/${task.id}`);
        statsMap[task.id] = sRes.data;
      }
      setStats(statsMap);
    } catch (err) {
      console.error('Error fetching tasks', err);
    }
  };

  const fetchDataEntryData = async () => {
    try {
      const [usersRes, tasksRes] = await Promise.all([
        axios.get(`${API_BASE}/users`),
        axios.get(`${API_BASE}/tasks-all`)
      ]);
      setDbUsers(usersRes.data);
      setAllTasks(tasksRes.data);
    } catch (err) {
      console.error('Error fetching DB data options', err);
    }
  };

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = { name: formData.get('name'), email: formData.get('email') };
    try {
      const res = await axios.post(`${API_BASE}/profile`, data);
      localStorage.setItem('todo_user', JSON.stringify(res.data));
      setUser(res.data);
      setView('dashboard');
    } catch (err) {
      alert('Error updating profile');
    }
  };

  const handleTaskSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = {
      user_id: user.id,
      title: formData.get('title'),
      start_date: formData.get('start_date'),
      duration: parseInt(formData.get('duration'))
    };
    try {
      await axios.post(`${API_BASE}/tasks`, data);
      setView('dashboard');
      fetchTasks();
    } catch (err) {
      alert('Error adding task');
    }
  };

  const handleCheckIn = async (taskId, status) => {
    const today = new Date().toISOString().split('T')[0];
    try {
      await axios.post(`${API_BASE}/checkin`, { task_id: taskId, date: today, status });
      fetchTasks();
      alert(`Check-in recorded: ${status.toUpperCase()}`);
    } catch (err) {
      alert('Already checked in or error occurred');
    }
  };

  const handleDbUserSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = { name: formData.get('name'), email: formData.get('email') };
    try {
      await axios.post(`${API_BASE}/profile`, data);
      e.target.reset();
      setDbMessage('User saved to database.');
      fetchDataEntryData();
    } catch (err) {
      setDbMessage('Failed to save user. Check email uniqueness.');
    }
  };

  const handleDbTaskSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = {
      user_id: parseInt(formData.get('user_id'), 10),
      title: formData.get('title'),
      start_date: formData.get('start_date'),
      duration: parseInt(formData.get('duration'), 10)
    };
    try {
      await axios.post(`${API_BASE}/tasks`, data);
      e.target.reset();
      setDbMessage('Task saved to database.');
      fetchDataEntryData();
    } catch (err) {
      setDbMessage('Failed to save task.');
    }
  };

  const handleDbCheckinSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = {
      task_id: parseInt(formData.get('task_id'), 10),
      date: formData.get('date'),
      status: formData.get('status')
    };
    try {
      await axios.post(`${API_BASE}/checkin`, data);
      e.target.reset();
      setDbMessage('Check-in saved to database.');
      if (user) {
        fetchTasks();
      }
    } catch (err) {
      setDbMessage('Failed to save check-in.');
    }
  };

  const handleSignOut = () => {
    localStorage.removeItem('todo_user');
    setUser(null);
    setTasks([]);
    setStats({});
    setView('profile');
  };

  const handleDailyEmailTrigger = async () => {
    setEmailSending(true);
    try {
      const res = await axios.post(`${API_BASE}/email/daily-profile-update`);
      alert(`Daily email update done. Sent: ${res.data.sent}, Failed: ${res.data.failed}`);
    } catch (err) {
      alert('Failed to send daily profile update emails. Check backend SMTP settings.');
    } finally {
      setEmailSending(false);
    }
  };

  return (
    <div className="app-container">
      <header className="header">
        <div>
          <h1 className="title" style={{ fontSize: '1.2rem', marginBottom: 0 }}>DoneDaily</h1>
          <p className="subtitle" style={{ fontSize: '0.7rem', marginBottom: 0 }}>Precision Habit Tracker</p>
        </div>
        {user && (
          <div className="avatar">{user.name[0]}</div>
        )}
      </header>

      {user && (
        <div className="nav-tabs">
          <div className={`tab ${view === 'dashboard' ? 'active' : ''}`} onClick={() => setView('dashboard')}>
            <LayoutDashboard size={18} style={{ marginBottom: 4 }} />
            <div>Dash</div>
          </div>
          <div className={`tab ${view === 'add-task' ? 'active' : ''}`} onClick={() => setView('add-task')}>
            <Plus size={18} style={{ marginBottom: 4 }} />
            <div>Add</div>
          </div>
          <div className={`tab ${view === 'profile' ? 'active' : ''}`} onClick={() => setView('profile')}>
            <User size={18} style={{ marginBottom: 4 }} />
            <div>User</div>
          </div>
          <div className={`tab ${view === 'data-entry' ? 'active' : ''}`} onClick={() => setView('data-entry')}>
            <Database size={18} style={{ marginBottom: 4 }} />
            <div>DB</div>
          </div>
        </div>
      )}

      {view === 'profile' && (
        <div className="glass-card">
          <h2 className="title">Setting Up</h2>
          <p className="subtitle">Let's start by creating your profile for daily email updates at 10 PM.</p>
          <form onSubmit={handleProfileSubmit}>
            <input name="name" placeholder="Full Name" defaultValue={user?.name} required />
            <input name="email" type="email" placeholder="Email Address" defaultValue={user?.email} required />
            <button type="submit" className="btn btn-primary">Save Profile</button>
          </form>
          {user && (
            <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleDailyEmailTrigger}
                disabled={emailSending}
              >
                {emailSending ? 'Sending Daily Update...' : 'Send Daily Update Email Now'}
              </button>
              <button type="button" className="btn btn-danger" onClick={handleSignOut}>
                Sign Out
              </button>
            </div>
          )}
        </div>
      )}

      {view === 'add-task' && (
        <div className="glass-card">
          <h2 className="title">New Challenge</h2>
          <p className="subtitle">Define your goal and duration. Missed days will automatically extend your timeline.</p>
          <form onSubmit={handleTaskSubmit}>
            <input name="title" placeholder="What is your goal?" required />
            <input name="duration" type="number" placeholder="Duration (Days)" required />
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: 8 }}>Start Date</label>
            <input name="start_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} />
            <button type="submit" className="btn btn-primary">Launch Challenge</button>
          </form>
        </div>
      )}

      {view === 'dashboard' && (
        <div className="dashboard-content">
          <h2 className="title">Your Progress</h2>
          {tasks.length === 0 ? (
            <p className="subtitle">No active challenges. Start one now!</p>
          ) : (
            tasks.map(task => {
              const s = stats[task.id] || { progress: 0, completed: 0, missed: 0, extraDays: 0 };
              return (
                <div key={task.id} className="glass-card task-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <h3 style={{ marginBottom: 4 }}>{task.title}</h3>
                      <p className="subtitle" style={{ marginBottom: 0 }}>Started {task.start_date}</p>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '1.2rem', fontWeight: 800 }}>{s.progress}%</span>
                    </div>
                  </div>

                  <div className="progress-container">
                    <div className="progress-bar" style={{ width: `${s.progress}%` }}></div>
                  </div>

                  <div className="stat-grid">
                    <div className="stat-item">
                      <span className="stat-value" style={{ color: 'var(--success)' }}>{s.completed}</span>
                      <span className="stat-label">Days Yes</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-value" style={{ color: 'var(--danger)' }}>{s.missed}</span>
                      <span className="stat-label">Missed</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-value">{task.duration}</span>
                      <span className="stat-label">Target</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-value" style={{ color: '#fbbf24' }}>{s.extraDays}</span>
                      <span className="stat-label">Extra Req</span>
                    </div>
                  </div>

                  <div style={{ marginTop: 20, display: 'flex', gap: 10 }}>
                    <button onClick={() => handleCheckIn(task.id, 'yes')} className="btn btn-success" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                      <CheckCircle size={18} /> Yes
                    </button>
                    <button onClick={() => handleCheckIn(task.id, 'no')} className="btn btn-danger" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                      <XCircle size={18} /> No
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {view === 'data-entry' && (
        <div className="dashboard-content">
          <div className="glass-card">
            <h2 className="title">DB Data Entry</h2>
            <p className="subtitle">Use these forms to insert rows directly into users, tasks, and checkins tables.</p>
            {dbMessage && <p className="subtitle" style={{ marginBottom: 12, color: '#cbd5e1' }}>{dbMessage}</p>}
          </div>

          <div className="glass-card">
            <h3 style={{ marginBottom: 12 }}>Add User</h3>
            <form onSubmit={handleDbUserSubmit}>
              <input name="name" placeholder="User Name" required />
              <input name="email" type="email" placeholder="User Email" required />
              <button type="submit" className="btn btn-primary">Save User</button>
            </form>
          </div>

          <div className="glass-card">
            <h3 style={{ marginBottom: 12 }}>Add Task</h3>
            <form onSubmit={handleDbTaskSubmit}>
              <label className="field-label">User</label>
              <select name="user_id" required defaultValue="">
                <option value="" disabled>Select user</option>
                {dbUsers.map((u) => (
                  <option key={u.id} value={u.id}>{u.id} - {u.name} ({u.email})</option>
                ))}
              </select>
              <input name="title" placeholder="Task Title" required />
              <label className="field-label">Start Date</label>
              <input name="start_date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} />
              <input name="duration" type="number" min="1" placeholder="Duration (Days)" required />
              <button type="submit" className="btn btn-primary">Save Task</button>
            </form>
          </div>

          <div className="glass-card">
            <h3 style={{ marginBottom: 12 }}>Add Check-in</h3>
            <form onSubmit={handleDbCheckinSubmit}>
              <label className="field-label">Task</label>
              <select name="task_id" required defaultValue="">
                <option value="" disabled>Select task</option>
                {allTasks.map((t) => (
                  <option key={t.id} value={t.id}>{t.id} - {t.title}</option>
                ))}
              </select>
              <label className="field-label">Date</label>
              <input name="date" type="date" required defaultValue={new Date().toISOString().split('T')[0]} />
              <label className="field-label">Status</label>
              <select name="status" required defaultValue="yes">
                <option value="yes">yes</option>
                <option value="no">no</option>
              </select>
              <button type="submit" className="btn btn-primary">Save Check-in</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
