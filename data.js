// Edit this file to add memories/photos/audio.
// Put photo files in: assets/photos/
// Put audio in: assets/audio/

const QUOTES = [
  "Do not be overcome by evil, but overcome evil with good.- Romans 12:21 NIV",
  "The Lord is my shepherd; Ishall not want. Psalms 23:1 NIV",
  "Have I not commanded you? Be strong and of good courage; do not be afraid, nor dismayed, for the Lord your God is with you wherever you go. Joshua 1:9 NIV",
  "The kingdom of heaven is like treasure hidden in a field. When a man found it , he hid it again, and then in his joy went and sold all he had and bought that field. Mat 13:44 NIV",
  "Fear not, for I am with you; be not dismayed, for I am your God. I will strengthen you, I will help you, I will uphold you with my righteous hand. Isaiah 41:10 NKJV",
  "Let the morning bring me word of your unfailing love, for I have put my trust in you. Show me the way I should go, for to you I entrust my life.-Psalms 143:8 NIV",
  "I can do all things through Christ who strengthens me. Philippians 4:13 NKJV",
  "Don't worry about anything; on the contrary, make your requests known to God by prayer and petition, with thanks giving.- Philippians 4:6 CJB",
  "For God gave us a Spirit who produces not timidity, but power, love and self-discipline.- 2 Timothy 1:7 CJB",
  "Don't let yourselves be disturbed. Trust in God and trust in me.- John 14:1 CJB",
  "For I know what plans I have in mind for you,' says Adonai, 'plans for well-being, not for bad things; so that you can have hope and a future.- Jeremieah 29:11 CJB",
];

const AUDIO_FILE = "assets/audio/The Road That Knows My Name.mp3"; // change or leave empty ""

// The first memory every account receives. It is saved once, dated the day the account was
// registered, and is read-only. Editing this text only affects accounts that don't have it yet.
const WELCOME_MEMORY = {
  title: "A Life worth remembering",
  tags: ["welcome", "getting-started", "myvault"],
  story: `Well, hello there! And welcome to MyVault. ❤️
I'm rather glad you made it here.
Life has a funny way of moving on before we've had the chance to properly appreciate it. Conversations fade, little details disappear, photographs get buried somewhere in our galleries, and sometimes we forget how much we've actually lived.
There are entire worlds hidden in the little details of an ordinary life. A conversation that stayed with you, a place you once visited, a season you survived, a person who made you laugh, or a thought that changed the way you see things.
Most of these things will never make it into history books. Some won't even make it into your long-term memory. And let's be honest, your brain has probably misplaced a few things already. 😂
But they happened. They mattered. They were yours.
That's where this little space comes in.
MyVault is your personal corner of the internet to collect, preserve and revisit the moments that make up your life. Think of it as a home for the things you'd rather not leave to the unreliable mercy of human memory.
Here's a little tour of your new home:
MEMORIES
Tell your stories. Record the funny, beautiful, ordinary, ridiculous and unforgettable moments. Give them dates, titles and tags. Future you might appreciate knowing why that seemingly insignificant Tuesday was actually quite memorable.

GALLERY
Keep your photographs and videos together. The people, places, adventures, celebrations and even the questionable hairstyles you'd rather not forget.

AUDIO
Preserve voices, conversations, little recordings and sounds that photographs simply cannot capture. Sometimes hearing a familiar voice is worth a thousand pictures.

NOTES
A home for your thoughts, ideas, reflections, random observations and those brilliant midnight revelations you absolutely must remember the following morning.

LIBRARY
Keep your reading materials, books and intellectual adventures organised. Because apparently, collecting knowledge is another perfectly acceptable hobby.

A FEW FRIENDLY SUGGESTIONS
• Don't wait for extraordinary occasions to document your life.
• Give your memories meaningful titles and dates.
• Use tags to make things easier to find.
• Attach photographs, videos and recordings whenever they add to your stories.
• Explore the different sections and make use of everything available.
• Don't feel pressured to document everything. Some moments deserve entire paragraphs; others deserve a single photograph.

Most importantly, don't turn this into another chore. You're not here to maintain a perfect archive, compete with anyone or prove that you're living an interesting life.
You're here to preserve a life.
One day, you might open something you recorded years ago and find yourself smiling at a person you almost forgot you used to be. You might rediscover a thought, remember a voice or realise just how far you've come.
And wouldn't that be lovely?
So, make yourself comfortable. Explore, write, record, collect and occasionally come back to see what past you has been up to.
Here's to the memories you'll make, the ones you'll keep, and the ones you'll be rather grateful you didn't forget.
Welcome home, you. 🥂❤️`
};
const PHOTOS = [
  // Add your photos here after placing them in assets/photos/
  // Example:
  // { src: "assets/photos/us-1.jpg", caption: "Beach day" },
  // { src: "assets/photos/us-2.jpg", caption: "That smile" }

];
