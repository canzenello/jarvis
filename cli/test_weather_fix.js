// Test the enhanced weather display
const { exec } = require('child_process');

function testWeather() {
    console.log('🌦️ Testing enhanced weather display...\n');
    
    exec('echo "whats the weather" | timeout 20 node dist/jarvis-cli.js', { 
        cwd: process.cwd(),
        timeout: 25000 
    }, (error, stdout, stderr) => {
        console.log('=== Weather Test Output ===');
        console.log(stdout);
        
        if (stderr) {
            console.log('\n=== Errors ===');
            console.log(stderr);
        }
        
        // Check for improvements
        const improvements = [
            { check: 'Location:', description: 'Shows location information' },
            { check: 'Temperature:', description: 'Shows temperature' },
            { check: 'Condition:', description: 'Shows weather condition' },
            { check: 'Humidity:', description: 'Shows humidity data' },
            { check: 'Wind:', description: 'Shows wind information' },
            { check: 'Pressure:', description: 'Shows pressure data' },
            { check: 'Last updated:', description: 'Shows timestamp' },
            { check: 'Not available', description: 'Handles missing data gracefully' }
        ];
        
        console.log('\n=== Enhancement Check ===');
        improvements.forEach(item => {
            if (stdout.includes(item.check)) {
                console.log(`✅ ${item.description}`);
            } else {
                console.log(`❌ Missing: ${item.description}`);
            }
        });
        
        if (stdout.includes('Enhanced:') && stdout.includes('Weather Information:')) {
            console.log('\n🎉 Weather display enhancements working!');
        } else {
            console.log('\n⚠️ Weather enhancements may need more work');
        }
    });
}

testWeather();