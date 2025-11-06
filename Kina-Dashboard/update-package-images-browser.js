/**
 * Browser Console Script to Update Package Images
 * 
 * Instructions:
 * 1. Log into your admin dashboard
 * 2. Open the browser console (F12)
 * 3. Copy and paste this entire script
 * 4. Press Enter to run
 * 
 * This will update all package images at once.
 */

async function updatePackageImages() {
  const updates = [
    {
      title: 'Standard Room',
      image_url: '/assets/Room EDITED1.png'
    },
    {
      title: 'Open Cottage',
      image_url: '/assets/YellowStoneEDITED3.png'
    },
    {
      title: 'Standard Cottage',
      image_url: '/assets/cottage_1.JPG'
    },
    {
      title: 'Family Cottage',
      image_url: '/assets/CottageEdited4.png'
    },
    {
      title: 'Grand Function Hall',
      image_url: '/assets/FUNCTION HALLWAY EDITED2.png'
    },
    {
      title: 'Intimate Function Hall',
      image_url: '/assets/FUNCTION HALLWAY EDITED2.png'
    }
  ];

  console.log('🔄 Starting package image updates...\n');

  try {
    const response = await fetch('/api/packages/update-images', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({ updates })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('❌ Error:', data.error || 'Failed to update images');
      return;
    }

    console.log('📊 Update Results:');
    console.log(`✅ Successfully updated: ${data.updated} packages\n`);

    data.results.forEach(result => {
      if (result.success) {
        console.log(`✅ "${result.title}" → ${result.package.image_url}`);
      } else {
        console.error(`❌ "${result.title}": ${result.error}`);
      }
    });

    console.log('\n✨ Done! Refresh the page to see the new images.');
    
    // Optionally reload packages
    if (typeof loadPackages === 'function') {
      console.log('🔄 Reloading packages...');
      await loadPackages();
    }
  } catch (error) {
    console.error('❌ Fatal error:', error);
  }
}

// Run the update
updatePackageImages();

